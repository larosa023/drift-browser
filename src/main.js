// Drift — a lightweight Chromium browser (Electron)
// Main process: window, tabs, shields, sessions, shortcuts, downloads.
// Startup timing and process memory, printed when DRIFT_PERF=1 is set (for profiling).
const __T0 = Date.now();
const PERF_ON = !!process.env.DRIFT_PERF;
global.PERF = PERF_ON ? (l) => console.log(`[perf] ${String(Date.now() - __T0).padStart(5)}ms ${l}`) : () => {};

const {
  app, BaseWindow, WebContentsView, ipcMain, session, Menu, shell, dialog,
  protocol, net, clipboard, nativeTheme, webContents, webFrameMain, nativeImage, screen, systemPreferences,
} = require('electron');
// castlabs' Electron build adds Widevine (protected video: NBA, Netflix, Disney+, Spotify...).
// Stock Electron has no `components`; everything below works without it.
const { components } = require('electron');
const path = require('path');
const fs = require('fs');
// Chrome extension support (tabs/popups/action APIs + Chrome Web Store installs).
// Must be required before the app is ready: it registers the crx:// scheme.
const { ElectronChromeExtensions } = require('electron-chrome-extensions');
const { installChromeWebStore, uninstallExtension } = require('electron-chrome-web-store');
const { Bookmarks, chromiumProfiles, fromChromiumJSON, fromNetscapeHTML, toNetscapeHTML } = require('./bookmarks');
const { Passwords } = require('./passwords');
const { Autofill } = require('./autofill');
const { PageText, skipHost: pageTextSkip } = require('./pagetext');
const WALLPAPERS = require('./wallpapers');
const isle = require('./isle');
const { FILE_TYPES, BOOST_ARG, launchTargets, launchRequestFor } = require('./launch.js');

// ---------------------------------------------------------------------------
// Constants & small helpers
// ---------------------------------------------------------------------------

const GAP = 8;            // space around the page
const FIND_H = 46;        // height of the find bar
const TITLE_H = 40;       // height of the top toolbar (address bar, drag area, window buttons)
const BOOKMARKS_H = 30;   // height of the bookmarks bar
const RAIL_W = 52;        // width of the icon-only sidebar
const SIDE_HEAD = 36;     // the side panel's header (title and buttons), drawn by the UI
// Floating pages: a gap around the page and rounded corners (Settings → Appearance). Flush: none.
const floating = () => settings.pageStyle === 'floating' && !settings.compact;
// A page showing a playing video gets square corners until the video stops: rounding a page
// that redraws 30 to 60 times a second costs extra drawing work (with 4 streams, about a fifth
// more CPU).
const pageRadius = (tab) => (floating() && !htmlFullscreen && !(tab && tab.videoOn) ? Math.max(0, Math.min(20, Number(settings.corners) || 0)) : 0);
const UI_DIR = path.join(__dirname, 'ui');
const PAGES_DIR = path.join(__dirname, 'pages');
const NEWTAB = 'drift://newtab/';
const AUDIO_HOOK = fs.readFileSync(path.join(__dirname, 'audio-hook.js'), 'utf8');
const SEARCH_ENGINES = {
  brave:      { name: 'Brave Search', url: 'https://search.brave.com/search?q=%s' },
  duckduckgo: { name: 'DuckDuckGo',   url: 'https://duckduckgo.com/?q=%s' },
  google:     { name: 'Google',       url: 'https://www.google.com/search?q=%s' },
  bing:       { name: 'Bing',         url: 'https://www.bing.com/search?q=%s' },
  startpage:  { name: 'Startpage',    url: 'https://www.startpage.com/do/search?q=%s' },
};

const DEFAULT_SETTINGS = {
  searchEngine: 'brave',
  suggestions: true,
  shields: true,
  shieldsAllow: [],          // hostnames where shields are off (built-in engine)
  shieldsEngine: 'ubo',      // 'ubo' = bundled uBlock Origin, 'builtin' = lighter built-in blocker
  theme: 'system',           // system | dark | light
  accent: '#ff6a3d',
  sidebarWidth: 264,
  sidebarHidden: false,
  sidebarRail: false,        // icon-only sidebar
  titleBar: true,
  bookmarksBar: true,
  homeNewTab: false,         // + and Ctrl+T open the homepage (new tab page) instead of the command bar
  forceDark: false,          // darken every site (Chromium's auto dark mode, like Opera)
  forceDarkOff: [],          // hostnames excluded from force dark
  offerPasswords: true,
  offerForms: true,          // offer saved name, email, phone and address on web forms
  offerSaveForms: true,      // after you send a form with a new address, offer to save it
  zoomLevels: {},            // { host: zoom factor } for sites you zoomed
  zaps: {},                  // { host: [CSS selectors] } parts of sites you chose to hide (element zapper)
  tweaks: {},                // site tweaks you switched from their default ({ 'yt.shorts': false, … }; see tweaks.js)
  pageStyle: 'flush',        // 'flush': the page runs to the window's edges · 'floating': a gap and rounded corners around it
  corners: 10,               // corner rounding of floating pages (px)
  uiFont: 'default',         // the interface's font (see UI_FONTS in ui.js)
  scrollbars: 'drift',       // drift | hidden | system: page scrollbars (slim and themed, hidden, or Windows' own)
  tabSize: 'normal',         // compact | normal | roomy: height of tabs in the sidebar
  mica: false,               // Windows 11: see-through, blurred desktop behind the sidebar and toolbar
  customCss: '',             // your own CSS for Drift's interface (Settings → Appearance → Advanced)
  dlSort: false,             // put downloads in Downloads\Videos, \Images, \Music, \Documents, \Installers, \Archives
  isle: true,                // show downloads on Isle (the Dynamic Island for Windows) when it's running
  translateTo: 'English',    // the language "Translate page" turns pages into (with the AI panel's model)
  sidePanel: { url: '', width: 380 },   // the side panel's site and width (shared by windows)
  palette: 'default',        // colour theme (see PALETTES); 'windows' follows the Windows accent and wallpaper
  aiUrl: 'http://127.0.0.1:11434',     // Ollama, for the AI panel (runs on your own PC)
  aiModel: '',                         // the model the AI panel uses ('' = the first one Ollama has)
  removedExtensions: [],     // removed extensions whose folder couldn't be deleted yet
  blockSites: [],            // blocked sites: nothing from them loads at all, not even inside other pages
  blockedSites: [],          // no-download sites: nothing downloads while you're on them (or from them), subdomains included
  siteGlow: true,            // the sidebar's corner glow takes the colour of the site you're on
  motion: true,              // Drift's small animations (tabs moving, the star popping, …)
  webgpu: false,             // offer WebGPU to sites (off: requesting it froze the window for seconds on some PCs)
  shareProcesses: false,     // tabs of the same site share one process (much less memory with many tabs; set at startup)
  blockPopups: true,         // pop-up blocker (see popupVerdict)
  cleanLinks: true,          // strip tracking parameters from links you copy (ui/cleanurl.js)
  tabPreviews: true,         // preview card when the pointer rests on a tab
  compact: false,            // compact mode: page fills the window; sidebar/toolbar slide in at the edges
  workspaces: false,         // workspaces on (Settings): separate sets of tabs, Essentials shared
  wsList: [],                // [{ id, name, icon }]
  popupAllow: [],            // hostnames allowed to open pop-ups
  lastVersion: '',           // the version that last ran (shows What's new after an update)
  wallpaper: '',             // '' (none) | 'builtin:<id>' | 'file:<name in userData/wallpapers>'
  wallpaperDim: 0.35,        // 0..0.85 tint over the wallpaper so text stays readable
  wallpaperBlur: 0,          // px
  wallpaperNewTab: true,     // also show it on the new tab page
  restoreTabs: true,
  startupBoost: false,       // Windows starts Drift hidden at sign-in, so the first window opens faster (installed copy only)
  keepRunning: false,        // closing Drift keeps it running hidden, ready to reopen at once (installed copy on Windows only)
  sleepTabs: true,
  sleepMinutes: 20,
  autoTidy: true,            // tabs you haven't opened for tidyHours move to "Tidied tabs" under the tab list
  tidyHours: 24,
  pageWords: true,           // keep the words on pages you visit (on this PC) so History can find them
  permissions: {},           // { "origin|perm": true/false }
  hiddenActions: [],         // (old setting, no longer used)
  pinnedActions: [],         // extension ids whose buttons stay in the toolbar; the rest are under the puzzle button
  hiddenSites: [],           // sites removed from the new tab page's tiles
  unpacked: [],              // folders of extensions loaded with "Load unpacked"
  bounds: null,
  maximized: false,
};

const userData = () => app.getPath('userData');
const file = (n) => path.join(userData(), n);

function readJSON(name, fallback) {
  try { return JSON.parse(fs.readFileSync(file(name), 'utf8')); } catch { return fallback; }
}
// Saves while browsing are written in the background, so a slow disk (or a virus scanner
// checking each write on Windows) never stalls the browser. Each save goes to its own temp
// file and only replaces the real one if nothing newer was saved meanwhile.
const saveGen = new Map();   // file name -> number of the latest save
const pendingWrites = new Map();   // file name -> latest contents not yet on disk
let tmpSeq = 0;
function writeJSON(name, data) {
  let json;
  try { json = JSON.stringify(data); } catch (e) { console.error('save failed', name, e.message); return; }
  const gen = (saveGen.get(name) || 0) + 1; saveGen.set(name, gen);
  pendingWrites.set(name, json);
  const tmp = file(`${name}.${process.pid}-${++tmpSeq}.tmp`);
  fs.promises.mkdir(userData(), { recursive: true })
    .then(() => fs.promises.writeFile(tmp, json))
    .then(() => saveGen.get(name) === gen ? fs.promises.rename(tmp, file(name)).then(() => { if (saveGen.get(name) === gen) pendingWrites.delete(name); }) : fs.promises.unlink(tmp))
    .catch((e) => { console.error('save failed', name, e.message); fs.promises.unlink(tmp).catch(() => {}); });
}
// For saves that must be on disk before Drift exits (quitting, closing the last window).
function writeJSONSync(name, data) {
  saveGen.set(name, (saveGen.get(name) || 0) + 1);   // any background save still running is older
  pendingWrites.delete(name);
  try {
    fs.mkdirSync(userData(), { recursive: true });
    const tmp = file(name + '.tmp');
    fs.writeFileSync(tmp, JSON.stringify(data));
    fs.renameSync(tmp, file(name));
  } catch (e) { console.error('save failed', name, e.message); }
}
function debounce(fn, ms) {
  let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
}
// Like debounce, for saves: anything still waiting is written when Drift quits (flushSaves).
const pendingFlush = new Set();
function debounceSave(fn, ms) {
  let t = null;
  const run = () => { clearTimeout(t); t = null; pendingFlush.delete(run); fn(); };
  return () => { clearTimeout(t); t = setTimeout(run, ms); pendingFlush.add(run); };
}
function flushSaves() {
  for (const run of [...pendingFlush]) { try { run(); } catch (e) { console.error('flush', e.message); } }
  for (const [name, json] of pendingWrites) {
    try { fs.writeFileSync(file(name + '.tmp'), json); fs.renameSync(file(name + '.tmp'), file(name)); } catch (e) { console.error('save failed', name, e.message); }
  }
  pendingWrites.clear();
}
function semverCmp(a, b) {
  const x = String(a).split('.').map(Number), y = String(b).split('.').map(Number);
  for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) - (y[i] || 0);
  return 0;
}
function hostOf(u) { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return ''; } }
const cleanUrl = require('./ui/cleanurl.js');
// Copying a link: without its tracking parameters (Settings → Clean links when copying).
function copyLink(url) { clipboard.writeText(settings.cleanLinks ? cleanUrl(url) : url); }
function isInternal(u) { return !u || u.startsWith('drift:') || u === 'about:blank'; }

function toUrl(text) {
  let t = (text || '').trim();
  if (!t) return NEWTAB;
  // A file path, as typed or pasted (Explorer's "Copy as path" adds quotes): open the file.
  const unq = t.replace(/^"(.*)"$/, '$1');
  if (/^[a-zA-Z]:[\\/]/.test(unq) || /^\\\\[^\\]+\\/.test(unq) || (unq.startsWith('/') && unq.length > 1 && fs.existsSync(unq))) { try { return require('url').pathToFileURL(unq).href; } catch {} }
  if (t.startsWith('?')) return searchUrl(t.slice(1).trim());
  if (/^(https?|file|drift|about|view-source|chrome-extension):/i.test(t)) return t;
  if (/^localhost(:\d+)?([/?#].*)?$/i.test(t) || /^\d{1,3}(\.\d{1,3}){3}(:\d+)?([/?#].*)?$/.test(t)) return 'http://' + t;
  if (!/\s/.test(t) && /^[^\s/]+\.[a-z]{2,}(:\d+)?([/?#].*)?$/i.test(t)) return 'https://' + t;
  return searchUrl(t);
}
function searchUrl(q) {
  const eng = SEARCH_ENGINES[settings.searchEngine] || SEARCH_ENGINES.brave;
  return eng.url.replace('%s', encodeURIComponent(q));
}

// No-download sites (settings.blockedSites): "https://www.bad.com/x" → "bad.com".
function normalizeBlockHost(v) {
  let h = String(v || '').trim().toLowerCase();
  if (!h) return '';
  try { h = new URL(/^[a-z][a-z0-9+.-]*:\/\//.test(h) ? h : 'http://' + h).hostname; } catch { return ''; }
  h = h.replace(/^www\./, '').replace(/\.$/, '');
  return /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(h) ? h : '';
}
// Blocked sites (settings.blockSites): is this address on one of them (or a subdomain)?
function isBlockSiteUrl(url) {
  if (!settings.blockSites || !settings.blockSites.length) return false;
  let h = ''; try { h = new URL(url).hostname.toLowerCase(); } catch { return false; }
  return settings.blockSites.some(b => h === b || h.endsWith('.' + b));
}
function isBlockedUrl(url) {
  if (!settings.blockedSites || !settings.blockedSites.length) return false;
  let h = ''; try { h = new URL(url).hostname.toLowerCase(); } catch { return false; }
  return settings.blockedSites.some(b => h === b || h.endsWith('.' + b));
}
// A Chrome-like user agent so sites don't treat us as an "embedded" app.
// Google's sign-in pages refuse browsers that look tampered with. Since mid-2026 the
// old trick (claiming to be Firefox) fails, because Chromium still sends its client-hint
// headers and JS features. A clean, consistent Chrome identity everywhere passes.
// On Google's sign-in pages (accounts.google.com) Drift shows its true, untouched identity:
// Chromium as Electron ships it, with no version claim, no DevTools-protocol session and no
// page patches. Claiming to be Chrome there makes Google run Chrome-only checks that an
// embedded engine fails ("This browser or app may not be secure"); the honest engine passes.
// Every other site sees the Chrome identity below.
const GOOGLE_SIGNIN = /^accounts\.google\.[a-z.]+$/i;
function isSignin(url) { try { return GOOGLE_SIGNIN.test(new URL(url).hostname); } catch { return false; } }
function engineUA() {
  const plat = process.platform === 'win32' ? 'Windows NT 10.0; Win64; x64'
    : process.platform === 'darwin' ? 'Macintosh; Intel Mac OS X 10_15_7' : 'X11; Linux x86_64';
  return `Mozilla/5.0 (${plat}) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${process.versions.chrome} Electron/${process.versions.electron} Safari/537.36`;
}
function uaFor(url) { return isSignin(url) ? engineUA() : chromeUA(); }
// Put a page into sign-in mode or normal mode before it loads `url`.
function setMode(wc, url) {
  const signin = isSignin(url);
  wc.__driftSignin = signin;
  if (signin) {
    try { if (wc.debugger.isAttached()) wc.debugger.detach(); } catch {}
    wc.__driftIdentity = false;
  }
  const want = uaFor(url);
  if (wc.getUserAgent() !== want) wc.setUserAgent(want);
  if (!signin && /^https?:/.test(url || '')) applyIdentity(wc);
}
// Load a URL with the right identity for where it's going.
function loadIn(wc, url) {
  const tab = wcToTab.get(wc.id);
  if (tab && darkSwitchNeeded(tab, url)) { openInFreshView(tab, url); return Promise.resolve(); }
  setMode(wc, url);
  return wc.loadURL(url).catch(() => {});
}
// Force dark is fixed when a tab's page process starts, so a tab going from a page without it
// (like the new tab page) to a site with it needs a new page. Decide that before the site
// starts loading, not after: otherwise the site loads twice (a visible stall on heavy sites).
function darkSwitchNeeded(tab, url) {
  return !!(tab.view && /^(https?|file):/i.test(url || '') && wantsDark(url) !== !!tab.dark);
}
function openInFreshView(tab, url) {
  const wc = tab.view.webContents;
  let restore = null;
  try {
    // The history so far plus the new site as the current entry: the site loads once, and
    // Back still leads where it did.
    const entries = wc.navigationHistory.getAllEntries().slice(0, wc.navigationHistory.getActiveIndex() + 1)
      .map(e => ({ url: e.url, title: e.title || '' }));
    entries.push({ url, title: '' });
    restore = { entries, index: entries.length - 1 };
  } catch {}
  const muted = tab.muted;
  destroyView(tab);
  tab.url = url;
  ensureView(tab, restore);
  const nwc = tab.view.webContents;
  if (muted) nwc.setAudioMuted(true);
  if (tab.volume !== 1) nwc.once('did-finish-load', () => applyVolume(tab));
  if (tab.id === activeId) {
    if (extensions) { try { extensions.selectTab(nwc); } catch {} }
    layout(); focusPage();
  } else if (tab.glance) { layout(); focusPage(); }
  push();
}
// Switch identity when a page navigates or redirects into Google sign-in. The first request
// to Google has to carry the honest identity, so restart that navigation after switching.
// Leaving sign-in (the cookie-setting redirects back to the site) is never interrupted; the
// page switches back once it lands.
function guardUserAgent(wc) {
  const enter = (e) => {
    if (e.isMainFrame === false) return;
    const url = e.url; if (!/^https?:/.test(url || '')) return;
    if (!isSignin(url) || wc.__driftSignin) return;
    e.preventDefault();
    setMode(wc, url);
    wc.loadURL(url).catch(() => {});
  };
  wc.on('will-navigate', enter);
  wc.on('will-redirect', enter);
  // Back on the site, switch to the Chrome identity at the next link the user follows (before
  // its request goes out). Changing identity on a page that has already loaded makes Chromium
  // re-request it, which would replay sign-in's one-time redirect, so the page sign-in lands on
  // keeps the engine identity. Google's own hops on the way back are left alone.
  wc.on('will-navigate', (e) => {
    if (!wc.__driftSignin || e.isMainFrame === false) return;
    const url = e.url; if (!/^https?:/.test(url || '') || isSignin(url)) return;
    let from = ''; try { from = new URL(wc.getURL()).hostname; } catch {}
    if (/^accounts\.(google\.[a-z.]+|youtube\.com)$/i.test(from)) return;
    e.preventDefault();
    setMode(wc, url);
    wc.loadURL(url).catch(() => {});
  });
  // Google sending you back to the site (a redirect, after "Continue"): switch to the Chrome
  // identity before that request goes out. Otherwise the site's sign-in callback and everything
  // after it carry the engine identity, a different browser from the one that started the
  // sign-in, and sites that check (Cloudflare's dashboard) start over at their login page.
  // Restarting here is safe: the redirect hasn't been followed yet, so its one-time code is
  // used once, and redirects back from Google are plain GETs. Google's own hops (youtube.com,
  // google.com cookie setters) are left alone.
  wc.on('will-redirect', (e) => {
    if (!wc.__driftSignin || e.isMainFrame === false) return;
    const url = e.url; if (!/^https?:/.test(url || '') || isSignin(url)) return;
    let host = ''; try { host = new URL(url).hostname; } catch { return; }
    if (/(^|\.)(google\.[a-z.]+|youtube\.com|googleusercontent\.com|gstatic\.com)$/i.test(host)) return;
    e.preventDefault();
    setMode(wc, url);
    wc.loadURL(url).catch(() => {});
  });
  // "Sign in with Google" popups: their first load happens before these hooks can act.
  wc.on('did-create-window', (child, details) => {
    const cwc = child.webContents;
    if (isSignin(details.url) && !cwc.__driftSignin) { setMode(cwc, details.url); cwc.loadURL(details.url).catch(() => {}); }
  });
}

// The Chrome version Drift reports (see extensions/drift-hints/identity.json).
function identity() {
  try { return JSON.parse(fs.readFileSync(path.join(hintsPath(), 'identity.json'), 'utf8')); } catch { return null; }
}
const ENGINE_MAJOR = Number(process.versions.chrome.split('.')[0]);
const IDENTITY = identity();
const CLAIM = IDENTITY && IDENTITY.enabled !== false && IDENTITY.chromeMajor > ENGINE_MAJOR ? IDENTITY : null;   // null: report the engine as-is
function chromeUA() {
  const major = CLAIM ? CLAIM.chromeMajor : ENGINE_MAJOR;
  const plat = process.platform === 'win32' ? 'Windows NT 10.0; Win64; x64'
    : process.platform === 'darwin' ? 'Macintosh; Intel Mac OS X 10_15_7'
    : 'X11; Linux x86_64';
  return `Mozilla/5.0 (${plat}) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${major}.0.0.0 Safari/537.36`;
}

// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------

let settings;
let history;            // Map url -> {url,title,visits,last}
let searches = [];       // search history, newest first: [{ q, engine, url, t }] (drift://history)
// Per-window state. Drift can have several windows; the variables below always describe the
// window being handled right now (the "current" window). Every entry point — a message from a
// window's sidebar UI, an event from one of its tabs, a window event — switches to the right
// window first with useWin(). Everything else (settings, history, bookmarks, downloads,
// extensions) is shared by all windows.
let win, ui;
let tabs = [];          // this window's tabs, in sidebar order
let activeId = null;
let overlay = null;     // null | 'palette' | 'peek' | menus…
let findOpen = false;
let htmlFullscreen = false;
let nextTabId = 1;
let nextWinId = 1;
let closedTabs = [];    // for Ctrl+Shift+T
const windows = [];     // window contexts
let cur = null;         // the current window's context
let lastFocused = null; // the window the user used last (for actions with no window of their own)
const zOrder = [];      // windows, most recently created or focused first (≈ which is on top)
let quitting = false;   // quitting with windows open: the session was saved once, with all of them
let sessionEnding = false;   // Windows is signing out or shutting down: close for real
const WIN_KEYS = ['win', 'ui', 'tabs', 'activeId', 'overlay', 'findOpen', 'htmlFullscreen', 'splits', 'toastView', 'toastShown', 'toastTimer', 'toastToken', 'toastSize'];
function saveCtx() {
  if (!cur) return;
  cur.win = win; cur.ui = ui; cur.tabs = tabs; cur.activeId = activeId; cur.overlay = overlay; cur.findOpen = findOpen;
  cur.htmlFullscreen = htmlFullscreen; cur.splits = splits; cur.toastView = toastView; cur.toastShown = toastShown;
  cur.toastTimer = toastTimer; cur.toastToken = toastToken; cur.toastSize = toastSize;
}
function useWin(ctx) {
  if (!ctx || ctx === cur) return cur;
  saveCtx();
  const prev = cur;
  cur = ctx;
  ({ win, ui, tabs, activeId, overlay, findOpen, htmlFullscreen, splits, toastView, toastShown, toastTimer, toastToken, toastSize } = ctx);
  return prev;
}
function newWinCtx() {
  return { id: nextWinId++, win: null, ui: null, tabs: [], activeId: null, overlay: null, findOpen: false, htmlFullscreen: false,
    splits: [], toastView: null, toastShown: false, toastTimer: null, toastToken: 0, toastSize: { w: 360, h: 64 }, ready: false, folders: [] };
}
// Run fn for each window (as the current window), then switch back.
function forEachWin(fn) {
  saveCtx();
  const prev = cur;
  for (const ctx of [...windows]) { useWin(ctx); try { fn(ctx); } catch (e) { console.error(e); } }
  if (prev && windows.includes(prev)) useWin(prev);
}
const ctxOfTab = (tab) => windows.find(c => c.id === tab.wid) || null;
const ctxOfUi = (wc) => windows.find(c => c.ui && c.ui.webContents === wc) || null;
const ctxOfWin = (w) => windows.find(c => c.win === w) || null;
function useTab(tab) { const c = tab && ctxOfTab(tab); if (c) useWin(c); return c; }
// For work that runs later (timers, after an await): capture the window now, and run the
// callback as that window, or not at all if it has closed meanwhile. (Events from other
// windows' tabs change which window is current in between.)
function inThisWin(fn) {
  const ctx = cur;
  return (...a) => { if (!ctx || !windows.includes(ctx)) return undefined; useWin(ctx); return fn(...a); };
}
// Every tab in every window.
function allTabs() { saveCtx(); return windows.flatMap(c => c.tabs); }
function findTab(id) { return allTabs().find(t => t.id === id) || null; }
let blocker = null;
let uboId = null;          // extension id of the bundled uBlock Origin while it's loaded
let extensions = null;     // ElectronChromeExtensions instance
let blockedTotal = 0;
let splits = [];          // split view pairs: { a: tabId, b: tabId, ratio, dir: 'row' | 'col' }
let essentials = [];       // [{ id, url, title, favicon }]: Essentials, shared by every window
let bookmarks = null;      // Bookmarks store
let passwords = null;      // Passwords store
let autofill = null;       // saved forms (name, email, phone, address)
let pageText = null;       // words on pages you visited, for History search (pagetext.js)
let tidied = [];           // tabs auto tidy put away, newest first (tidied.json)
const downloads = [];
const wcToTab = new Map();

const saveSettings = debounceSave(() => writeJSON('settings.json', settings), 400);
const saveHistory = debounceSave(() => {
  const arr = [...history.values()].sort((a, b) => b.last - a.last).slice(0, 4000);
  writeJSON('history.json', arr);
}, 2000);
const saveSearches = debounceSave(() => writeJSON('searches.json', searches.slice(0, 5000)), 2000);
const saveEssentials = debounceSave(() => writeJSON('essentials.json', essentials), 300);
const saveSession = debounceSave(() => { if (windows.some(w => !w.private)) writeJSON('session.json', sessionSnapshot()); }, 800);

// A tab's back/forward history, small enough to save: addresses and titles, at most `max`
// entries around the current one. null when there's nothing to go back or forward to.
function tabHist(tab, max = 12) {
  let h = tab.sleepHistory;
  if (tab.view && !tab.view.webContents.isDestroyed()) {
    try { const nh = tab.view.webContents.navigationHistory; h = { entries: nh.getAllEntries(), index: nh.getActiveIndex() }; } catch {}
  }
  if (!h || !h.entries || h.entries.length < 2) return null;
  const ok = (u) => /^(https?|file|drift):/i.test(u || '');
  let entries = h.entries.map(e => ({ url: e.url, title: (e.title || '').slice(0, 200) }));
  let index = Math.max(0, Math.min(h.index, entries.length - 1));
  const from = Math.max(0, Math.min(index - Math.floor(max * 2 / 3), entries.length - max));
  entries = entries.slice(from, from + max); index -= from;
  if (!entries.every(e => ok(e.url)) || index < 0 || index >= entries.length) return null;
  return { entries, index };
}

// Session: every open window with its tabs. The first window's tabs are also stored at the top
// level, the format older versions of Drift read.
function windowSnapshot(c) {
  const kept = c.tabs.filter(t => !t.pinned && !isInternal(t.url));   // Essentials are saved on their own
  const idx = (id) => kept.findIndex(t => t.id === id);
  let bounds = null;
  try { if (c.win && !c.win.isDestroyed()) bounds = c.win.isMaximized() || c.win.isFullScreen() ? c.win.getNormalBounds() : c.win.getBounds(); } catch {}
  return {
    tabs: kept.map(t => { const hist = tabHist(t); return { url: t.url, title: t.title, favicon: (t.favicon || '').length < 12000 ? t.favicon : '', ...(t.ws ? { ws: t.ws } : {}), ...(t.folder ? { folder: t.folder } : {}), ...(hist ? { hist } : {}), used: t.lastActive || 0 }; }),
    ws: c.ws || null,
    ...((c.folders || []).length ? { folders: c.folders.filter(f => kept.some(t => t.folder === f.id)).map(f => ({ id: f.id, name: f.name, color: f.color, collapsed: !!f.collapsed })) } : {}),
    active: Math.max(0, idx(c.activeId)),
    splits: c.splits.map(sp => [idx(sp.a), idx(sp.b), sp.ratio, sp.dir]).filter(x => x[0] >= 0 && x[1] >= 0),
    ...(c.grid && c.grid.ids.length > 1 ? { grid: { tabs: c.grid.ids.map(idx).filter(i => i >= 0), layout: c.grid.layout, audio: c.grid.audio } } : {}),
    bounds, maximized: !!(c.win && !c.win.isDestroyed() && c.win.isMaximized()),
    ...(c.side && c.side.open && c.side.tab ? { side: c.side.tab.url } : {}),
  };
}
function sessionSnapshot() {
  saveCtx();
  const ws = windows.filter(w => !w.private).map(windowSnapshot);   // private windows leave nothing behind
  return { ...(ws[0] || { tabs: [], active: 0, splits: [] }), windows: ws };
}

function activeTab() { return tabs.find(t => t.id === activeId) || null; }

// Show a context menu in the current window. Clicks run later, so they switch back to this
// window first.
function popupMenu(template, opts = {}) {
  const ctx = cur;
  const wrap = (items) => items.map(it => {
    const out = { ...it };
    if (typeof it.click === 'function') out.click = (...a) => { useWin(ctx); return it.click(...a); };
    if (Array.isArray(it.submenu)) out.submenu = wrap(it.submenu);
    return out;
  });
  Menu.buildFromTemplate(wrap(template)).popup({ window: win, ...opts });
}

// ---------------------------------------------------------------------------
// Pushing state to the sidebar UI (coalesced)
// ---------------------------------------------------------------------------

// push() refreshes every window's sidebar (coalesced); each gets its own tabs and active page.
// At most ~30 updates a second: a busy page (Twitch, YouTube) fires loading, title, icon and
// audio events in bursts, and each update makes every sidebar re-render.
// push(ctx) refreshes just that window (something only it shows changed).
let manualDrag = null;   // backup window drag in progress (see 'win-drag')
let pushQueued = false, lastPush = 0, pushAll = false;
const pushSome = new Set();
function push(only) {
  if (only && only.win) pushSome.add(only); else pushAll = true;
  if (pushQueued) return;
  pushQueued = true;
  const wait = Math.max(0, 33 - (Date.now() - lastPush));
  const run = () => {
    pushQueued = false; lastPush = Date.now();
    const all = pushAll, some = new Set(pushSome); pushAll = false; pushSome.clear();
    forEachWin((c) => { if (all || some.has(c)) pushOne(); });
  };
  if (wait) setTimeout(run, wait); else setImmediate(run);
}
// Ads and trackers blocked: the page's count (shield button) refreshes about twice a second in
// its own window only; the session total, shown in every window, every few seconds. (Streaming
// sites block constantly; refreshing every window on each one made the others lag.)
let blockedShown = 0;
const blockedSoon = new Set();
function noteBlocked(t) {
  blockedTotal++;
  if (!t) return;
  t.blocked++;
  const c = ctxOfTab(t); if (!c || blockedSoon.has(c)) return;
  blockedSoon.add(c);
  setTimeout(() => { blockedSoon.delete(c); if (windows.includes(c)) push(c); }, 500);
}
setInterval(() => { if (blockedShown !== blockedTotal) { blockedShown = blockedTotal; push(); } }, 5000).unref();
function pushOne() {
  {
    if (!ui || ui.webContents.isDestroyed()) return;
    tidyFolders();
    const t = activeTab();
    const wc = t && t.view ? t.view.webContents : null;
    // What this sidebar already has: site icons (data URLs, often a few KB each) are sent only
    // when they change, the fixed lists once, and an update identical to the last isn't sent.
    const sent = cur.sent || (cur.sent = { icons: new Map(), statics: false, last: '' });
    if (sent.icons.size > tabs.length + 100) { const live = new Set(tabs.map(x => x.id)); for (const k of sent.icons.keys()) if (!live.has(k)) sent.icons.delete(k); }
    const statics = sent.statics ? {} : {
      wallpapers: WALLPAPERS.map(w => ({ id: w.id, name: w.name, css: w.css })),
      engines: Object.fromEntries(Object.entries(SEARCH_ENGINES).map(([k, v]) => [k, v.name])),
      platform: process.platform, canBoost: canBoost(), chrome: process.versions.chrome, appVersion: app.getVersion(),
    };
    const { permissions: _p, bounds: _b, zoomLevels: _z, removedExtensions: _r, hiddenActions: _h, unpacked: _u, hiddenSites: _hs, ...uiSettings } = settings;
    const state = {
      ...statics,
      folders: (cur.folders || []).map(f => ({ id: f.id, name: f.name, color: f.color, collapsed: !!f.collapsed })),
      tabs: tabs.map(x => {
        const o = {
          id: x.id, url: x.url, title: x.title, pinned: x.pinned, ws: x.ws, folder: x.folder || null,
          loading: x.loading, audible: x.audible, muted: x.muted, asleep: !x.view,
          volume: x.volume, hadAudio: x.hadAudio,
          crashed: x.crashed,
        };
        if (sent.icons.get(x.id) !== (x.favicon || '')) { o.favicon = x.favicon || ''; sent.icons.set(x.id, o.favicon); }
        return o;
      }),
      activeId,
      activeWcId: wc ? wc.id : -1,
      ws: wsOn() ? curWs() : null,
      splits: splits.map(sp => ({ a: sp.a, b: sp.b, dir: sp.dir })),
      grid: cur.grid ? { ids: cur.grid.ids, audio: cur.grid.audio } : null,
      nav: {
        url: t ? t.url : '',
        canGoBack: wc ? wc.navigationHistory.canGoBack() : false,
        canGoForward: wc ? wc.navigationHistory.canGoForward() : false,
        loading: t ? t.loading : false,
        secure: t ? t.url.startsWith('https:') : false,
        blocked: t ? t.blocked : 0,
        shieldsOn: t ? shieldsOnFor(t.url, !!cur.private) : settings.shields,
        bookmarked: !!(t && bookmarks && bookmarks.findByUrl(t.url)),
        dark: !!(t && t.dark),
        darkSite: t ? !settings.forceDarkOff.includes(hostOf(t.url)) : true,
        noDl: t ? isBlockedUrl(t.url) : false,
        zoom: wc ? Math.round(wc.getZoomFactor() * 100) : 100,
        tweaks: t ? siteTweaks.forUrl(t.url, settings.tweaks) : null,
      },
      settings: uiSettings,
      blockRestart: JSON.stringify(settings.blockSites || []) !== BLOCK_AT_START,
      private: !!(cur && cur.private),
      side: sideState(),
      passwordCount: passwords ? passwords.entries.length : 0,
      formsCount: autofill ? autofill.entries.length : 0,
      update: updateState,
      wallpaperCss: wallpaperCss(),
      themeInfo: themeInfo(),
      palettes: Object.entries(PALETTES).map(([id, p]) => ({ id, name: p.name, accent: p.accent, tint: p.tint })),
      desktopWallpaper: !!desktopWallpaperPath(),
      passwordsEncrypted: passwords ? passwords.canEncrypt() : false,
      blockedTotal: blockedShown,
      uboId: cur.private ? null : uboId,   // (extensions don't run in private windows)
      // A private window lists only its own downloads, a normal one never shows those.
      downloads: downloads.filter(d => !!d.private === !!cur.private).map(d => ({ ...d, item: undefined })),
      overlay, findOpen,
      maximized: win ? win.isMaximized() : false,
      dark: isDark(),
      windowCount: windows.length, windowId: cur ? cur.id : 0,
      defaultBrowser,
    };
    const json = JSON.stringify(state);
    if (json === sent.last) return;
    sent.last = json; sent.statics = true;
    perfCounts['w' + cur.id] = (perfCounts['w' + cur.id] || 0) + 1;
    ui.webContents.send('state', state);
  }
}
// The sidebar page (re)loaded: it has nothing yet, so the next update is sent in full.
function resetSent(c) { if (c) c.sent = null; }
// Send the same message to every window's sidebar UI.
function sendAll(ch, ...args) {
  saveCtx();
  for (const c of windows) if (c.ui && !c.ui.webContents.isDestroyed()) c.ui.webContents.send(ch, ...args);
}

// Colour themes: a tint for Drift's backgrounds (hue, strength 0-100) and an accent to go with it.
const PALETTES = {
  default:  { name: 'Drift',    accent: '#ff6a3d', tint: null },
  midnight: { name: 'Midnight', accent: '#6d8cff', tint: { h: 228, s: 42 } },
  ocean:    { name: 'Ocean',    accent: '#22a7f0', tint: { h: 200, s: 50 } },
  forest:   { name: 'Forest',   accent: '#34c38f', tint: { h: 152, s: 30 } },
  grape:    { name: 'Grape',    accent: '#a26bff', tint: { h: 272, s: 38 } },
  rose:     { name: 'Rose',     accent: '#ff5c8a', tint: { h: 342, s: 36 } },
  ember:    { name: 'Ember',    accent: '#ff7a3d', tint: { h: 18,  s: 40 } },
  sand:     { name: 'Sand',     accent: '#d9a441', tint: { h: 38,  s: 30 } },
  graphite: { name: 'Graphite', accent: '#9aa4b2', tint: { h: 220, s: 6 } },
  windows:  { name: 'Match Windows', accent: null, tint: null },
};
// "Match Windows": the Windows accent colour, and a tint from the desktop wallpaper's main colour.
let winThemeCache = null, wpMtime = null;
function windowsTheme() {
  const wp = desktopWallpaperPath();
  // The wallpaper file's date is checked at most every 30 s too (this runs on every sidebar update).
  if (!wpMtime || wpMtime.p !== wp || Date.now() - wpMtime.at > 30000) { let m = 0; try { m = wp ? fs.statSync(wp).mtimeMs : 0; } catch {} wpMtime = { p: wp, m, at: Date.now() }; }
  const mtime = wpMtime.m;
  let accent = '';
  try { const a = systemPreferences.getAccentColor && systemPreferences.getAccentColor(); if (/^[0-9a-f]{6}/i.test(a || '')) accent = '#' + a.slice(0, 6).toLowerCase(); } catch {}
  const key = wp + '|' + mtime + '|' + accent;
  if (winThemeCache && winThemeCache.key === key) return winThemeCache.v;
  let tint = null;
  if (wp) {
    try {
      // Average of the wallpaper's colourful pixels (greys count for little).
      const img = nativeImage.createFromPath(wp).resize({ width: 48, quality: 'good' });
      const bmp = img.toBitmap(), n = bmp.length / 4;
      let R = 0, G = 0, B = 0, W = 0;
      for (let i = 0; i < n; i++) {
        const b = bmp[i * 4], g = bmp[i * 4 + 1], r = bmp[i * 4 + 2];
        const mx = Math.max(r, g, b), mn = Math.min(r, g, b), w = 0.05 + (mx - mn) / 255;
        R += r * w; G += g * w; B += b * w; W += w;
      }
      if (W) tint = rgbToHueSat(R / W, G / W, B / W);
    } catch {}
  }
  if (!accent && tint) accent = hslToHex(tint.h, Math.max(55, tint.s), 58);
  const v = { accent: accent || PALETTES.default.accent, tint: tint ? { h: tint.h, s: Math.min(45, tint.s) } : null };
  winThemeCache = { key, v };
  return v;
}
function rgbToHueSat(r, g, b) {
  r /= 255; g /= 255; b /= 255;
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn, l = (mx + mn) / 2;
  if (!d) return { h: 0, s: 0 };
  const s = d / (1 - Math.abs(2 * l - 1));
  let h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  h = Math.round(h * 60); if (h < 0) h += 360;
  return { h, s: Math.round(s * 100) };
}
function hslToHex(h, s, l) {
  s /= 100; l /= 100;
  const k = (n) => (n + h / 30) % 12, a = s * Math.min(l, 1 - l);
  const f = (n) => Math.round(255 * (l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1))))).toString(16).padStart(2, '0');
  return '#' + f(0) + f(8) + f(4);
}
// The theme in use: { palette, accent, tint } (tint null = Drift's own greys).
function themeInfo() {
  const id = PALETTES[settings.palette] ? settings.palette : 'default';
  if (id === 'windows') { const w = windowsTheme(); return { palette: id, accent: w.accent, tint: w.tint }; }
  return { palette: id, accent: settings.accent, tint: PALETTES[id].tint };
}
function accentColor() { return themeInfo().accent; }
// The theme's background tint as CSS variables (shared with Drift's own pages).
function tintVars(t, dark) {
  if (!t) return null;
  const hsl = (sat, l) => `hsl(${t.h} ${Math.round(t.s * sat)}% ${l}%)`;
  return dark ? { '--bg': hsl(.55, 8), '--card': hsl(.45, 15), '--card-2': hsl(.5, 11), '--field': hsl(.45, 15), '--muted': hsl(.25, 60), '--faint': hsl(.2, 40) }
              : { '--bg': hsl(.6, 92), '--card': hsl(.5, 99), '--card-2': hsl(.55, 96), '--field': hsl(.5, 99), '--muted': hsl(.2, 42), '--faint': hsl(.15, 64) };
}
// Drift's pages (new tab, history, what's new, AI) take the theme's tint too.
function themed(html) {
  const t = themeInfo().tint; if (!t) return html;
  const css = (d) => Object.entries(tintVars(t, d)).map(([k, v]) => `${k}:${v}`).join(';');
  return html.replace('</head>', () => `<style>body.dark{${css(true)}}body.light{${css(false)}}</style></head>`);
}

function isDark() {
  return settings.theme === 'dark' || (settings.theme === 'system' && nativeTheme.shouldUseDarkColors);
}

// ---------------------------------------------------------------------------
// Layout
// ---------------------------------------------------------------------------

function contentRect() {
  const [w, h] = win.getContentSize();
  if (htmlFullscreen) return { x: 0, y: 0, width: w, height: h };
  const top = titleHeight() + bookmarksHeight() + (findOpen ? FIND_H : 0);
  const left = sidebarLeft();
  // The page runs to the window's right and bottom edges: one clean view, no frame around it
  // (less the side panel, when it's open).
  const sw = sideOpen() ? sideWidth(w - left) : 0;
  const m = floating() ? GAP : 0;   // floating: a gap to the right and below (and before the side panel)
  return { x: left, y: top, width: Math.max(0, w - left - sw - m), height: Math.max(0, h - top - m) };
}
// Side panel (a site kept open beside the page: chat, a schedule, a feed). One per window,
// on the right; its header is part of the UI, the site below it a page view of its own.
function sideOpen() { return !!(cur && cur.side && cur.side.open && !htmlFullscreen && !settings.compact); }
function sideWidth(avail) { return Math.round(Math.max(260, Math.min(settings.sidePanel.width || 380, Math.max(260, avail * 0.6)))); }
function sideRect() {
  const [w, h] = win.getContentSize();
  const top = titleHeight() + bookmarksHeight();
  const sw = sideWidth(w - sidebarLeft()), m = floating() ? GAP : 0;
  return { x: w - sw, y: top, width: sw - m, height: Math.max(0, h - top - m) };
}

function titleHeight() {
  if (settings.compact) return 0;
  return settings.titleBar && !win.isFullScreen() ? TITLE_H : GAP;
}
function bookmarksHeight() {
  return !settings.compact && settings.titleBar && settings.bookmarksBar && !win.isFullScreen() ? BOOKMARKS_H : 0;
}
function sidebarLeft() {
  if (settings.compact) return 0;
  if (settings.sidebarHidden) return GAP;
  return settings.sidebarRail ? RAIL_W : settings.sidebarWidth;
}

// The split containing a tab, if any.
function splitOf(id) { return splits.find(sp => sp.a === id || sp.b === id) || null; }

// Where each visible page goes: one pane normally, two in split view.
function panes() {
  const r = contentRect();
  const t = activeTab(); if (!t) return [];
  const g = htmlFullscreen ? null : gridOf(t.id);
  if (g) return gridPanes(g, r);
  const sp = htmlFullscreen ? null : splitOf(t.id);
  // While a tab is dragged over the page (to split): the half it would land in is left empty
  // (the sidebar shows "Split on the left" there) and the page moves aside to make room.
  const pv = !htmlFullscreen && cur && cur.splitPreview;
  if (pv && !sp) {
    const w1 = Math.round((r.width - GAP) / 2);
    return [{ tab: t, rect: pv.side === 'left' ? { x: r.x + w1 + GAP, y: r.y, width: r.width - w1 - GAP, height: r.height } : { x: r.x, y: r.y, width: w1, height: r.height } }];
  }
  if (!sp) return [{ tab: t, rect: r }];
  const A = tabs.find(x => x.id === sp.a), B = tabs.find(x => x.id === sp.b);
  let out;
  if (sp.dir === 'col') {
    const h1 = Math.round((r.height - GAP) * sp.ratio);
    out = [{ tab: A, rect: { x: r.x, y: r.y, width: r.width, height: h1 } },
           { tab: B, rect: { x: r.x, y: r.y + h1 + GAP, width: r.width, height: r.height - h1 - GAP } }];
  } else {
    const w1 = Math.round((r.width - GAP) * sp.ratio);
    out = [{ tab: A, rect: { x: r.x, y: r.y, width: w1, height: r.height } },
           { tab: B, rect: { x: r.x + w1 + GAP, y: r.y, width: r.width - w1 - GAP, height: r.height } }];
  }
  if (pv) return [out[pv.side === 'left' ? 1 : 0]];   // a split already: the pane on that side makes way
  return out;
}
// The empty half while dragging a tab over the page (where it would go), for the sidebar to draw.
function previewRect() {
  const pv = cur && cur.splitPreview; if (!pv || htmlFullscreen) return null;
  const r = contentRect(), t = activeTab(); if (!t) return null;
  const sp = splitOf(t.id);
  if (sp && sp.dir === 'col') {
    const h1 = Math.round((r.height - GAP) * sp.ratio);
    return pv.side === 'left' ? { x: r.x, y: r.y, width: r.width, height: h1 } : { x: r.x, y: r.y + h1 + GAP, width: r.width, height: r.height - h1 - GAP };
  }
  const w1 = sp ? Math.round((r.width - GAP) * sp.ratio) : Math.round((r.width - GAP) / 2);
  return pv.side === 'left' ? { x: r.x, y: r.y, width: w1, height: r.height } : { x: r.x + w1 + GAP, y: r.y, width: r.width - w1 - GAP, height: r.height };
}
// Drop a tab onto the page's left or right half (or onto another tab in the sidebar): split view.
function setSplitPreview(side) {
  const v = side === 'left' || side === 'right' ? { side } : null;
  const was = cur.splitPreview;
  if ((was && was.side) === (v && v.side)) return;
  cur.splitPreview = v; layout();
}
function splitDrop(id, side, baseId) {
  cur.splitPreview = null;
  const base = baseId != null ? findTab(Number(baseId)) : activeTab();
  const t = findTab(Number(id));
  if (!base || !t || t.id === base.id) { layout(); return; }
  if (gridOf(base.id)) { layout(); return; }
  const left = side === 'left';
  const sp = splitOf(base.id);
  if (sp && (sp.a === t.id || sp.b === t.id)) {
    // Already together: just put it on that side.
    if (left !== (sp.a === t.id)) [sp.a, sp.b] = [sp.b, sp.a];
  } else if (sp && baseId == null) {
    // Showing a split already: the new tab takes the place of the page on that side.
    const old = splitOf(t.id); if (old) splits = splits.filter(x => x !== old);
    if (gridOf(t.id)) removeFromGrid(t.id);
    if (left) sp.a = t.id; else sp.b = t.id;
    if (!t.pinned && base.ws) t.ws = base.ws;
  } else {
    if (base.id !== activeId) { activeId = base.id; }
    splitWith(t.id);
    const s2 = splitOf(base.id);
    if (s2 && left) [s2.a, s2.b] = [t.id, base.id];
  }
  // The sidebar order follows the screen: left tab first.
  const s3 = splitOf(t.id);
  if (s3) {
    const A = findTab(s3.a), B = findTab(s3.b);
    if (A && B && !A.pinned && !B.pinned) { tabs.splice(tabs.indexOf(A), 1); tabs.splice(tabs.indexOf(B), 0, A); }
  }
  activate(t.id);
  layout(); push(); saveSession();
}

// With the sidebar collapsed to icons (or hidden), notifications from the sidebar would sit
// under the page, so they're shown in a small view of their own above it, sized to fit.
let toastView = null, toastShown = false, toastTimer = null, toastToken = 0, toastSize = { w: 360, h: 64 };
function placeToast() {
  if (!toastView || !win) return;
  const r = contentRect();
  const w = Math.min(toastSize.w, Math.max(200, r.width - 16)), h = toastSize.h;
  toastView.setBounds({ x: r.x + 4, y: r.y + r.height - h - 4, width: w, height: h });
}
function showFloatingToast(t) {
  clearTimeout(cur && cur.toastIdle);
  if (!toastView) {
    toastView = new WebContentsView({ webPreferences: { sandbox: true, contextIsolation: true, preload: path.join(__dirname, 'ui', 'toast-preload.js') } });
    toastView.setBackgroundColor('#00000000');
    toastView.webContents.loadURL('drift://ui/toast.html');
  }
  toastToken = t.token;
  const view = toastView;   // this window's, even if another window is current when it loads
  const send = () => { if (!view.webContents.isDestroyed()) view.webContents.send('show', { html: t.html, dark: isDark(), accent: accentColor(), ms: Math.max(1500, Math.min(15000, t.ms || 3200)), motion: settings.motion !== false }); };
  if (view.webContents.isLoading()) view.webContents.once('did-finish-load', send); else send();
  clearTimeout(toastTimer);
  toastTimer = setTimeout(inThisWin(hideFloatingToast), Math.max(1500, Math.min(15000, t.ms || 3200)));
}
function hideFloatingToast() {
  clearTimeout(toastTimer);
  if (!toastShown) return;
  toastShown = false;
  try { win.contentView.removeChildView(toastView); } catch {}
  // Notifications are occasional: close the view (its own page process) after a minute unused.
  if (cur) { clearTimeout(cur.toastIdle); cur.toastIdle = setTimeout(inThisWin(() => {
    if (toastShown || !toastView) return;
    try { toastView.webContents.close(); } catch {}
    toastView = null; saveCtx();
  }), 60000); }
}

function restack() {
  const views = panes().map(p => p.tab && p.tab.view).filter(Boolean);
  if (sideOpen() && cur.side.tab && cur.side.tab.view && !cur.side.editing) views.push(cur.side.tab.view);
  const uiOnTop = overlay !== null && !htmlFullscreen;
  const want = uiOnTop ? [...views, ui] : [ui, ...views];
  // Above the pages and sidebar: a Glance preview (backdrop, then page), then notifications.
  const g = cur && cur.glance, extras = [];
  if (g && g.tab.view && !htmlFullscreen) extras.push(g.frame, g.tab.view);
  if (toastView && toastShown) extras.push(toastView);
  if (cur && cur.hoverShown && cur.hoverView) extras.push(cur.hoverView);
  want.push(...extras);
  const have = win.contentView.children;
  if (have.length === want.length && have.every((v, i) => v === want[i])) return;
  for (const c of have) if (!want.includes(c)) win.contentView.removeChildView(c);
  // Raising the UI over the page (opening an overlay) only needs the UI moved to the top.
  // Re-adding the page view too makes it repaint from blank for a few frames (a flash).
  const pagesOf = (list) => list.filter(v => v !== ui && v !== toastView && v !== (cur && cur.hoverView) && !(g && (v === g.frame || v === g.tab.view)));
  const curPages = pagesOf(win.contentView.children), wantPages = pagesOf(want);
  if (uiOnTop && curPages.length === wantPages.length && curPages.every((v, i) => v === wantPages[i])) {
    win.contentView.addChildView(ui);
    for (const v of extras) win.contentView.addChildView(v);
    return;
  }
  // Only touch views from the first one out of place: adding a view that's already attached
  // moves it to the top without detaching it. Detaching the sidebar UI would drop its focus
  // and cancel anything in progress there (like dragging a tab).
  const now = win.contentView.children;
  let i = 0; while (i < want.length && now[i] === want[i]) i++;
  for (let j = i; j < want.length; j++) win.contentView.addChildView(want[j]);
  // With two or more pages on screen at once (split view, the multiviewer, the side panel),
  // Chromium can leave every page but the last one it attached marked as hidden: it worked
  // out what covers what before their places were known. A hidden page doesn't draw, so its
  // video stalls and its sound plays over a frozen picture. Moving each page that was just
  // put on screen by a pixel and back makes Chromium look again.
  if (views.length > 1) {
    for (let j = i; j < want.length; j++) {
      const v = want[j];
      if (!views.includes(v) || v.webContents.isDestroyed()) continue;
      const b = v.getBounds();
      if (b.width < 2 || b.height < 2) continue;
      v.setBounds({ ...b, height: b.height + 1 });
      v.setBounds(b);
    }
  }
}

function layout() {
  if (!win || win.isDestroyed() || (cur && cur.parked)) return;   // a closed window kept ready shows nothing
  const [w, h] = win.getContentSize();
  const r = contentRect();
  const ps = panes();
  for (const p of ps) {
    if (!p.tab) continue;
    if (!p.tab.view) ensureView(p.tab);   // wake a sleeping split partner
    p.tab.lastActive = Date.now();
    p.tab.view.setBounds(p.rect);
    p.tab.view.setBorderRadius(pageRadius(p.tab));
  }
  const sp = ps.length === 2 && !gridOf(activeId) ? splitOf(activeId) : null;
  const gl = gridOf(activeId) && !htmlFullscreen ? cur.grid : null;
  if (cur.grid) applyGridAudio();
  if (overlay === 'peek') ui.setBounds({ x: 0, y: 0, width: (settings.sidebarRail && !settings.compact ? RAIL_W : settings.sidebarWidth) + 24, height: h });
  else if (overlay === 'peektop') ui.setBounds({ x: 0, y: 0, width: w, height: TITLE_H + (settings.bookmarksBar ? BOOKMARKS_H : 0) + 12 });
  else ui.setBounds({ x: 0, y: 0, width: w, height: h });
  if (sideOpen() && cur.side.tab && !cur.side.editing) {
    const st = cur.side.tab, sr = sideRect();
    if (!st.view) ensureView(st);
    st.view.setBounds({ x: sr.x + 1, y: sr.y + SIDE_HEAD, width: sr.width - 1, height: Math.max(0, sr.height - SIDE_HEAD) });
    st.view.setBorderRadius(pageRadius(st));
  }
  if (cur && cur.glance) {
    const g = cur.glance;
    if (!g.tab.view) ensureView(g.tab);
    g.frame.setBounds(r);
    g.tab.view.setBounds(glanceCard(r));
    g.tab.view.setBorderRadius(12);
    sendGlance();
  }
  if (toastShown) placeToast();
  restack();
  ui.webContents.send('layout', { content: r, fullscreen: htmlFullscreen || win.isFullScreen(), titleH: titleHeight(), bmH: bookmarksHeight(), left: sidebarLeft(),
    panes: ps.map(p => ({ id: p.tab ? p.tab.id : 0, rect: p.rect })), split: sp ? { dir: sp.dir, ratio: sp.ratio } : null, grid: gl ? { n: ps.length, audio: gl.audio } : null, activeId,
    side: sideOpen() ? { ...sideRect(), head: SIDE_HEAD } : null, preview: previewRect() && { rect: previewRect(), side: cur.splitPreview.side } });
}

function setOverlay(mode, keepFocus) {
  overlay = mode;
  layout();
  if (['palette', 'modal', 'extmenu', 'siteinfo', 'dlmenu', 'bmpop', 'zoompop', 'castpop', 'ask', 'tweakpop'].includes(mode)) ui.webContents.focus();
  else if (!keepFocus) focusPage();   // keepFocus: an extension popup just opened and must keep focus
  push();
}

// Give the active page keyboard focus. Only in the window that's already in front, and only
// when the page doesn't have focus yet: on Windows, focusing a page can re-activate its window,
// and with two windows restored that turned into an endless focus tug-of-war between them,
// freezing Drift and swallowing mouse clicks everywhere until it was closed.
let focusingPage = false;
function focusPage() {
  const t = cur && cur.glance ? cur.glance.tab : activeTab();
  if (!t || !t.view || findOpen) return;
  const wc = t.view.webContents;
  if (wc.isDestroyed() || wc.isFocused()) return;
  if (!win || win.isDestroyed() || !win.isFocused()) return;
  focusingPage = true;
  try { wc.focus(); } finally { focusingPage = false; }
}

// ---------------------------------------------------------------------------
// Tabs
// ---------------------------------------------------------------------------

function createTab(url = NEWTAB, opts = {}) {
  const tab = {
    id: nextTabId++, wid: cur.id, url, title: opts.title || '', favicon: opts.favicon || (faviconStore[hostOf(url)] || ''),
    pinned: !!opts.pinned, ess: null, home: null, homeTitle: null,
    ws: opts.pinned ? null : (opts.ws && settings.wsList.some(w => w.id === opts.ws) ? opts.ws : (settings.wsList.length ? curWs() : null)),
    view: null, loading: false, audible: false, muted: false,
    volume: 1, hadAudio: false,
    blocked: 0, lastActive: Date.now(), crashed: false,
  };
  // A restored tab keeps when you last used it (for auto tidy).
  if (typeof opts.used === 'number' && opts.used > 0 && opts.used < tab.lastActive) tab.lastActive = opts.used;
  // Back/forward history to come back with (a restored session, a reopened tab).
  if (opts.hist && Array.isArray(opts.hist.entries) && opts.hist.entries.length) tab.sleepHistory = opts.hist;
  let index = opts.index;
  if (index === undefined) {
    if (tab.pinned) index = tabs.filter(t => t.pinned).length;
    else if (opts.openerId) {
      // Open next to the tab that opened it (like Chrome).
      const i = tabs.findIndex(t => t.id === opts.openerId);
      index = i >= 0 ? i + 1 : tabs.length;
    } else index = tabs.length;
  }
  // Pinned tabs stay grouped at the top (a tab opened from a pinned one goes after them).
  const pinnedCount = tabs.filter(t => t.pinned).length;
  index = tab.pinned ? Math.min(index, pinnedCount) : Math.max(index, pinnedCount);
  tabs.splice(index, 0, tab);
  // Into a folder: the one asked for, the one it lands inside, or its opener's (opened right after it).
  if (!tab.pinned) {
    const prev = tabs[index - 1], next = tabs[index + 1];
    if (opts.folder) tab.folder = folderOf(opts.folder) ? opts.folder : null;
    else if (opts.folder === undefined && prev && prev.folder && (next && next.folder === prev.folder || prev.id === opts.openerId)) tab.folder = prev.folder;
  }
  if (!opts.lazy) ensureView(tab);
  if (opts.activate !== false) activate(tab.id);
  else { push(); saveSession(); }
  return tab;
}

// Force dark is a per-renderer Chromium setting, so it's chosen when a tab's view is created.
function wantsDark(url) {
  if (!settings.forceDark || !/^(https?|file):/i.test(url || '')) return false;
  return !settings.forceDarkOff.includes(hostOf(url));
}

// Background behind a tab's page before it draws: the theme's page colour (matches the new tab page).
function pageBase() { return isDark() ? '#1b1b20' : '#fafafb'; }
function baseFor(url) { return isInternal(url) || /^(chrome-extension|devtools):/.test(url || '') ? pageBase() : '#ffffff'; }
// Everything a tab's page reports (title, loading, audio, popups…) is handled as the tab's
// window — looked up when the event fires, since a tab can move to another window.
function bindToTab(wc, tab) {
  const wrapped = new WeakMap();
  const wrap = (fn) => {
    if (typeof fn !== 'function') return fn;
    let w = wrapped.get(fn);
    if (!w) {
      w = function (...a) {
        try { useTab(tab); return fn.apply(this, a); }
        catch (e) {
          // A handler (often Electron's own) running for a page that's already been torn down,
          // as happens while Drift closes: nothing left to do, so don't raise an error dialog.
          if (/has been destroyed/i.test(e && e.message || '')) { console.warn('[tab] ignored after teardown:', e.message); return undefined; }
          throw e;
        }
      };
      wrapped.set(fn, w);
    }
    return w;
  };
  // Electron's internal events (named "-...") are left as they are.
  for (const m of ['on', 'once', 'addListener', 'prependListener', 'prependOnceListener']) { const orig = wc[m].bind(wc); wc[m] = (ev, fn) => orig(ev, typeof ev === 'string' && ev[0] === '-' ? fn : wrap(fn)); }
  for (const m of ['off', 'removeListener']) { const orig = wc[m].bind(wc); wc[m] = (ev, fn) => orig(ev, wrapped.get(fn) || fn); }
  const swoh = wc.setWindowOpenHandler.bind(wc);
  wc.setWindowOpenHandler = (fn) => swoh(wrap(fn));
}
function ensureView(tab, restore) {
  if (tab.view) return tab.view;
  if (!restore && tab.sleepHistory && tab.sleepHistory.entries.length) restore = tab.sleepHistory;   // waking from sleep
  tab.sleepHistory = null;
  tab.dark = wantsDark(tab.url);
  const extPage = /^chrome-extension:/.test(tab.url);
  const view = new WebContentsView({
    webPreferences: {
      ...(isPrivateTab(tab) ? { session: getPrivateSession() } : {}),
      sandbox: true, contextIsolation: true, nodeIntegration: false,
      spellcheck: true, scrollBounce: true,
      navigateOnDragDrop: true,   // a file (or link) dropped on the page opens, as in Chrome
      // Preload scripts in iframes (not Node) only for extension pages, whose panes (like
      // uBlock Origin's dashboard) need the extension APIs there. On web pages it would set up
      // a script context in every ad and embed frame: memory and time for nothing.
      nodeIntegrationInSubFrames: extPage,
      additionalArguments: tab.dark ? ['--blink-settings=forceDarkModeEnabled=true'] : [],

    },
  });
  // Until a page has drawn, show the theme's page colour instead of a white flash. Web pages
  // switch to white once their document is ready (pages without a background expect white,
  // like Chrome); Drift's own pages keep the theme colour.
  view.setBackgroundColor(pageBase());
  bindToTab(view.webContents, tab);
  // Once the document is ready, match the colour behind the page to what the page itself paints:
  // its own background if it has one (dark sites stay dark — no white flash), white only if it
  // has none (like Chrome). Checked again after load for pages that set it late.
  const matchBase = () => {
    const wc = view.webContents; if (wc.isDestroyed()) return;
    const url = wc.getURL();
    if (isInternal(url) || /^(chrome-extension|devtools):/.test(url)) { view.setBackgroundColor(pageBase()); return; }
    wc.executeJavaScriptInIsolatedWorld(1998, [{ code: `(() => {
      const bg = (el) => el ? getComputedStyle(el).backgroundColor : '';
      const solid = (c) => !!c && c !== 'transparent' && !(c.indexOf('rgba') === 0 && c.split(',').pop().trim() === '0)');
      const h = bg(document.documentElement), b = bg(document.body);
      return solid(h) ? h : solid(b) ? b : '';
    })()` }]).then((c) => {
      if (view.webContents.isDestroyed()) return;
      const m = /rgba?\((\d+),\s*(\d+),\s*(\d+)/.exec(c || '');
      view.setBackgroundColor(m ? '#' + [m[1], m[2], m[3]].map(n => Number(n).toString(16).padStart(2, '0')).join('') : '#ffffff');
    }).catch(() => {});
  };
  view.webContents.on('dom-ready', matchBase);
  view.webContents.on('did-finish-load', matchBase);
  view.webContents.on('did-start-navigation', (e) => {
    // Going from a web page to Drift's new tab page (or back): use the right colour from the start.
    if (e.isMainFrame && !e.isSameDocument && !view.webContents.isDestroyed()) view.setBackgroundColor(isInternal(e.url) ? pageBase() : baseFor(view.webContents.getURL()));
  });
  view.webContents.on('did-navigate', (_e, url) => {
    // A web tab that moved to an extension page: recreate it with iframe support (keeps history).
    if (!extPage && /^chrome-extension:/.test(url) && tab.view === view) { tab.url = url; setImmediate(() => { if (tab.view === view && useTab(tab)) rebuildView(tab); }); }
  });
  // Per-tab volume for Web Audio in iframes (embedded games, players), on tabs whose volume
  // you changed: as soon as each iframe loads. Pages are otherwise left untouched (see
  // page-preload.js).
  if (!extPage) view.webContents.on('did-frame-navigate', (_e, url, _code, _status, isMain, pid, rid) => {
    if (isMain || !/^https?:/.test(url) || tab.volume === 1) return;
    try { const f = webFrameMain.fromId(pid, rid); if (f && !f.isDestroyed()) f.executeJavaScript(`${AUDIO_HOOK};window.__driftAudio.set(${tab.volume});`).catch(() => {}); } catch {}
  });
  tab.videoOn = false;
  view.setBorderRadius(pageRadius(tab));
  tab.view = view;
  tab.crashed = false;
  const wc = view.webContents;
  wcToTab.set(wc.id, tab);
  wireTab(tab, wc);
  if (extensions && !isPrivateTab(tab)) { try { extensions.addTab(wc, (ctxOfTab(tab) || cur).win); } catch {} }   // (extensions don't run in private windows)
  setMode(wc, tab.url);
  // Muting and volume belong to the tab, not its page: carry them over (after sleep, too).
  if (tab.muted) wc.setAudioMuted(true);
  if (tab.volume !== 1) wc.once('did-finish-load', () => applyVolume(tab));
  if (restore && restore.entries.length) wc.navigationHistory.restore(restore).catch(() => loadIn(wc, tab.url));
  else loadIn(wc, tab.url);
  return view;
}

// Recreate a tab's page (e.g. to switch force dark on/off) keeping its back/forward history.
function rebuildView(tab) {
  if (!tab.view) return;
  const wc = tab.view.webContents;
  let restore = null;
  try {
    restore = { entries: wc.navigationHistory.getAllEntries(), index: wc.navigationHistory.getActiveIndex() };
  } catch {}
  const zoomFactor = wc.getZoomFactor();
  const muted = tab.muted;
  destroyView(tab);
  ensureView(tab, restore);
  const nwc = tab.view.webContents;
  nwc.once('did-finish-load', () => { nwc.setZoomFactor(zoomFactor); if (tab.volume !== 1) applyVolume(tab); });
  if (muted) nwc.setAudioMuted(true);
  if (tab.id === activeId) {
    if (extensions) { try { extensions.selectTab(nwc); } catch {} }
    layout(); focusPage();
  } else if (tab.glance) { layout(); focusPage(); }
  push();
}

function wireTab(tab, wc) {
  const upd = () => { if (tab.glance) sendGlance(); push(ctxOfTab(tab)); saveSession(); };
  wc.on('did-start-loading', () => { tab.loading = true; if (tab.glance) sendGlance(); push(ctxOfTab(tab)); });
  wc.on('did-stop-loading', () => { tab.loading = false; if (tab.glance) sendGlance(); push(ctxOfTab(tab)); });
  wc.on('page-title-updated', (_e, title) => {
    tab.title = title; if (tab.pinned) noteEssentialLook(tab); upd();
    const h = history.get(tab.url); if (h) { h.title = title; saveHistory(); }
  });
  wc.on('page-favicon-updated', (_e, icons) => resolveTabIcon(tab, wc, icons));
  // Sites that never announce an icon (or announce it late) are handled after load.
  wc.on('did-finish-load', () => setTimeout(() => resolveTabIcon(tab, wc, []), 400));
  wc.on('will-navigate', (e) => {
    // A link or the new tab page's search box leading to a site that needs force dark switched.
    if (e.defaultPrevented || e.isMainFrame === false || tab.view !== null && tab.view.webContents !== wc) return;
    if (darkSwitchNeeded(tab, e.url)) { e.preventDefault(); setImmediate(() => { if (tab.view && tab.view.webContents === wc && useTab(tab)) openInFreshView(tab, e.url); }); }
  });
  wc.on('did-start-navigation', (d) => {
    if (d.isMainFrame && !d.isSameDocument) { tab.blocked = 0; notePendingNav(d.url, wc.id); }
  });
  wc.on('did-redirect-navigation', (d) => { if (d.isMainFrame) notePendingNav(d.url, wc.id); });
  // Parts of the site you hid with the zapper stay hidden (set as soon as the page exists).
  wc.on('dom-ready', () => { applyZaps(wc); applyScrollbars(wc); applyTweakCss(wc); });
  wc.on('did-navigate', (_e, url) => {
    tab.__volReloadOffered = false; tab.__volReached = false;
    if (hostOf(url) !== tab.iconHost) tab.iconHost = '';
    if (hostOf(url) !== hostOf(tab.url)) tab.favicon = faviconStore[hostOf(url)] || '';
    tab.url = url; addHistory(url, wc.getTitle()); upd(); grabPageWords(tab, wc, url);
    if (/^https?:/.test(url)) applySiteZoom(wc, url);
    if (wantsDark(url) !== !!tab.dark && !isInternal(url)) setImmediate(() => { if (useTab(tab)) rebuildView(tab); });
    if (pendingLogin && pendingLogin.wcId === wc.id) offerSavePassword();
    if (pendingForm && pendingForm.wcId === wc.id) offerSaveForm();
  });
  wc.on('did-navigate-in-page', (_e, url, isMain) => {
    if (isMain) { tab.url = url; addHistory(url, wc.getTitle()); upd(); grabPageWords(tab, wc, url); }
    if (isMain && pendingLogin && pendingLogin.wcId === wc.id) offerSavePassword();
    if (isMain && pendingForm && pendingForm.wcId === wc.id) offerSaveForm();
  });
  wc.on('did-fail-load', (_e, code, desc, url, isMain) => {
    if (!isMain || code === -3) return; // -3 = aborted (normal)
    showErrorPage(wc, url, code, desc);
  });
  wc.on('audio-state-changed', (e) => { tab.audible = e.audible; if (e.audible) tab.hadAudio = true; push(ctxOfTab(tab)); });
  // Keep a custom volume applied as the page navigates or adds frames/players.
  wc.on('did-frame-finish-load', () => { if (tab.volume !== 1) applyVolume(tab); });
  wc.on('media-started-playing', () => { if (tab.volume !== 1) { applyVolume(tab); recheckVolume(tab); } checkVideo(tab); setTimeout(() => checkVideo(tab), 1500); });
  wc.on('media-paused', () => checkVideo(tab));
  // A page that crashed: the one on screen reloads straight away (once; if it crashes again
  // within half a minute you're asked instead, so it can't loop). One in the background
  // reloads when you go back to it. A page that stops responding gets a way out.
  wc.on('render-process-gone', (_e, d) => {
    if (d && d.reason === 'clean-exit') return;
    tab.crashed = true;
    if (tab.__hangReload) { tab.__hangReload = false; tab.crashed = false; setTimeout(() => { if (!wc.isDestroyed()) wc.reload(); }, 200); push(ctxOfTab(tab)); return; }
    if (tabOnScreen(tab)) {
      const again = tab.lastCrash && Date.now() - tab.lastCrash < 30000;
      tab.lastCrash = Date.now();
      if (!again) { tab.crashed = false; setTimeout(() => { if (!wc.isDestroyed()) wc.reload(); }, 300); tabToast(tab, { text: `${hostOf(tab.url) || 'This page'} crashed and was reloaded`, icon: 'reload', ms: 4500 }); }
      else tabToast(tab, { text: `${hostOf(tab.url) || 'This page'} keeps crashing`, icon: 'info', ms: 12000, action: { reloadTab: tab.id } });
    }
    push(ctxOfTab(tab));
  });
  wc.on('unresponsive', () => {
    if (!tabOnScreen(tab)) return;
    tabToast(tab, { text: `${hostOf(tab.url) || 'This page'} isn't responding`, icon: 'info', ms: 15000, action: { hangTab: tab.id } });
  });
  wc.on('found-in-page', (_e, r) => {
    ui.webContents.send('find-result', { active: r.activeMatchOrdinal, matches: r.matches });
  });
  wc.on('enter-html-full-screen', () => { if (tab.glance) expandGlance(); htmlFullscreen = true; win.setFullScreen(true); layout(); });
  wc.on('leave-html-full-screen', () => { htmlFullscreen = false; win.setFullScreen(false); layout(); });
  wc.on('zoom-changed', (_e, dir) => zoom(dir === 'in' ? 1 : -1));
  wc.on('before-input-event', (e, input) => { if (handleShortcut(input)) e.preventDefault(); });
  // In split view, clicking into a page makes it the one the toolbar controls.
  wc.on('focus', () => {
    if (tab.id === activeId) return;
    const sp = splitOf(tab.id), g = gridOf(tab.id);
    if ((sp && sp === splitOf(activeId)) || (g && g === gridOf(activeId))) {
      activeId = tab.id;
      if (g) applyGridAudio();
      if (extensions) { try { extensions.selectTab(wc); } catch {} }
      if (findOpen) closeFind(); else layout();
      push(ctxOfTab(tab));
    }
  });
  wc.on('context-menu', (_e, p) => pageContextMenu(tab, wc, p));
  wc.on('before-input-event', (_e, ie) => {
    if (ie.type !== 'keyDown') return;
    // Alt pressed: a Glance may follow, have its backdrop ready.
    if (ie.key === 'Alt' && !ie.isAutoRepeat && !tab.glance) { const c = ctxOfTab(tab); if (c && !c.glance && !(c.glanceFrame && !c.glanceFrame.webContents.isDestroyed())) { useWin(c); glanceFrame(); releaseGlanceFrame(c.glanceFrame); } }
  });
  wc.setWindowOpenHandler(({ url, disposition, referrer }) => {
    // A file from your computer dropped on the page opens in a new tab. (A web page can't open
    // local files itself; these come from the drop, with no page as the referrer.)
    if (/^file:/i.test(url) && (!referrer || !referrer.url || referrer.url === 'about:client')) {
      createTab(url, { activate: true, openerId: tab.id });
      return { action: 'deny' };
    }
    const why = popupVerdict(tab, wc, url);
    if (why) { popupBlocked(tab, url, why); return { action: 'deny' }; }
    // Real popups (sign-in windows etc.) stay popups so window.opener keeps working. So do blank
    // pages a site you allowed opens to fill in itself.
    if (disposition === 'new-window' || isBlankPopup(url)) {
      wc.once('did-create-window', (child) => guardPopupWindow(child.webContents, tab));
      return { action: 'allow', overrideBrowserWindowOptions: {
        width: 520, height: 700, autoHideMenuBar: true, backgroundColor: '#ffffff',
        webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false },
      } };
    }
    createTab(url, { activate: disposition !== 'background-tab', openerId: tab.id });
    return { action: 'deny' };
  });
}

// ---------------------------------------------------------------------------
// Pop-up blocker
// ---------------------------------------------------------------------------
// A page may open a new tab or window only just after you click or press a key in it, and only
// one per click (like Chrome). On top of that, two tricks pop-under ads use are blocked:
// - a click on plain page content (not a link, button or control), or on a see-through layer
//   covering most of the page, that opens a different site;
// - a click on a link that opens a third site (neither the link's nor the page's).
// Clicks inside embedded frames (sign-in and payment buttons) count as clicks. Sites you
// "Always allow" skip all of this, as do Drift's and extensions' own pages.
const POPUP_ACT_MS = 5000;
function siteOf(u) {
  const h = hostOf(u);
  if (!h || /^[\d.]+$|:/.test(h)) return h;
  const p = h.split('.');
  const n = p.length > 2 && p[p.length - 1].length === 2 && /^(co|com|net|org|gov|edu|ac|or|ne|go)$/.test(p[p.length - 2]) ? 3 : 2;
  return p.slice(-n).join('.');
}
function popupVerdict(tab, wc, url) {
  if (!settings.blockPopups || !/^(https?|file):/i.test(tab.url) || settings.popupAllow.includes(hostOf(tab.url))) return null;
  const now = Date.now(), act = wc.__act || 0, pre = wc.__pre;
  if (now - act > POPUP_ACT_MS) return 'no-click';
  wc.__act = 0;                                   // one per click
  // A blank page opened for a script to fill in (ads write into it or send it elsewhere).
  // Drift opens tabs itself, so the script couldn't reach it and you'd be left with an empty tab.
  if (isBlankPopup(url)) return 'blank';
  if (pre && Math.abs(pre.t - act) < 1500) {      // what the click in the page itself landed on
    const dest = siteOf(url), page = siteOf(tab.url);
    if (dest !== page && (pre.link ? dest !== siteOf(pre.link) : !pre.interactive)) return 'hijack';
  }
  return null;
}
// A pop-up window a page opened (a sign-in window, say) gets the same rules for anything it
// opens in turn: pop-ups inside pop-ups were how ad chains got around the blocker. Pages it
// opens as tabs go to the window of the tab that opened it.
function guardPopupWindow(pwc, openerTab) {
  if (!pwc || pwc.isDestroyed() || pwc.__guarded) return;
  pwc.__guarded = true;
  pwc.setWindowOpenHandler(({ url, disposition }) => {
    const pseudo = { url: pwc.getURL(), glance: false, id: -1 };
    const why = popupVerdict(pseudo, pwc, url);
    if (why) { console.log(`[popups] blocked (${why}) in a pop-up window on ${hostOf(pseudo.url)}: ${String(url).slice(0, 120)}`); return { action: 'deny' }; }
    if (disposition === 'new-window' || isBlankPopup(url)) {
      pwc.once('did-create-window', (child) => guardPopupWindow(child.webContents, openerTab));
      return { action: 'allow', overrideBrowserWindowOptions: { width: 520, height: 700, autoHideMenuBar: true, backgroundColor: '#ffffff',
        webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false } } };
    }
    const c = openerTab && ctxOfTab(openerTab) || lastFocused || windows[0];
    if (c) { useWin(c); createTab(url, { activate: disposition !== 'background-tab' }); }
    return { action: 'deny' };
  });
}
function isBlankPopup(url) { return !url || /^about:blank([#?]|$)/i.test(url); }
function popupBlocked(tab, url, why) {
  if (why === 'blank') {   // nothing to open later; just say so
    console.log(`[popups] blocked (blank) on ${hostOf(tab.url)}`);
    const c = ctxOfTab(tab); if (!c) return;
    const now = Date.now(); if (now - (tab.popupToastAt || 0) < 8000) return; tab.popupToastAt = now;
    if ((tab.glance ? c.glance && c.glance.tab === tab : c.activeId === tab.id) && c.ui && !c.ui.webContents.isDestroyed())
      c.ui.webContents.send('toast', { text: `Pop-up blocked on ${hostOf(tab.url)}`, icon: 'shield', action: { popup: tab.id, host: hostOf(tab.url), noOpen: true } });
    return;
  }
  tab.blockedPopups = [...(tab.blockedPopups || []).slice(-4), url];
  console.log(`[popups] blocked (${why}) on ${hostOf(tab.url)}: ${String(url).slice(0, 120)}`);
  const c = ctxOfTab(tab); if (!c) return;
  const now = Date.now();
  if (now - (tab.popupToastAt || 0) < 8000) return;   // one notice per burst
  tab.popupToastAt = now;
  const show = (tab.glance ? c.glance && c.glance.tab === tab : c.activeId === tab.id);
  if (show && c.ui && !c.ui.webContents.isDestroyed()) c.ui.webContents.send('toast', { text: `Pop-up blocked on ${hostOf(tab.url)}`, icon: 'shield', action: { popup: tab.id, host: hostOf(tab.url) } });
}
function openBlockedPopup(id) {
  const tab = findTab(id) || (cur && cur.glance && cur.glance.tab.id === id ? cur.glance.tab : null);
  const url = tab && tab.blockedPopups && tab.blockedPopups.pop();
  if (!url) return;
  if (!tab.glance) useTab(tab);
  createTab(url, { openerId: tab.glance ? undefined : tab.id });
}

// Picture in picture from anywhere on a page or its tab: the video under the pointer if there
// is one, otherwise the biggest video on the page (including ones inside embedded players).
async function pipAny(wc, p) {
  if (!wc || wc.isDestroyed()) return;
  const pf = p && p.frame && !p.frame.isDestroyed() ? p.frame : null;
  const frames = pf ? [pf] : [];
  try { for (const f of wc.mainFrame.framesInSubtree) if (f !== pf && !f.isDestroyed()) frames.push(f); } catch {}
  let best = null, area = 0;
  for (const f of frames) {
    try {
      const a = await f.executeJavaScript(`Math.max(0, ...[...document.querySelectorAll('video')].map(v => v.readyState ? Math.max(1, v.clientWidth * v.clientHeight) : 0))`);
      if (a > area || (f === pf && a > 0 && !best)) { area = a; best = f; }
      if (f === pf && a > 0) break;   // the frame you right-clicked has one: that's it
    } catch {}
  }
  if (!best) {
    const t = wcToTab.get(wc.id), c = t && ctxOfTab(t);
    if (c && c.ui && !c.ui.webContents.isDestroyed()) c.ui.webContents.send('toast', { text: 'No video on this page', icon: 'popout', ms: 2200 });
    return;
  }
  pipAt(wc, { frame: best, x: best === pf ? p.x : -1, y: best === pf ? p.y : -1 });
}
// Picture in picture for the video under the pointer (right-click menu), or the largest one.
function pipAt(wc, p) {
  const f = p.frame && !p.frame.isDestroyed() ? p.frame : wc.mainFrame;
  f.executeJavaScript(`(() => {
    const vs = [...document.querySelectorAll('video')]; if (!vs.length) return;
    const X = ${Number(p.x) || 0}, Y = ${Number(p.y) || 0};
    const v = vs.find(v => { const r = v.getBoundingClientRect(); return X >= r.left && X <= r.right && Y >= r.top && Y <= r.bottom; })
      || vs.sort((a, b) => b.clientWidth * b.clientHeight - a.clientWidth * a.clientHeight)[0];
    if (document.pictureInPictureElement === v) return document.exitPictureInPicture();
    v.disablePictureInPicture = false;
    return v.requestPictureInPicture().then(() => {}, () => {});
  })()`, true).catch(() => {});
}

// ---------------------------------------------------------------------------
// Tab previews: resting the pointer on a tab in the sidebar shows a card beside it with the
// title, site, state and a picture of the page. Pictures are taken when you leave a tab (while
// it's still on screen; hidden pages can't be captured) and of the current tab on hover, kept
// small (a JPEG of ~30 KB per tab). The card is a small view of its own, above the page.
// ---------------------------------------------------------------------------
function captureThumb(tab) {
  const wc = tab.view && tab.view.webContents; if (!wc || wc.isDestroyed() || isInternal(tab.url)) return Promise.resolve(null);
  const url = tab.url;
  return wc.capturePage().then((img) => new Promise((resolve) => setTimeout(() => {   // encode after the switch has drawn
    if (img.isEmpty()) return resolve(null);
    const sz = img.getSize();
    tab.thumb = { url, at: Date.now(), data: 'data:image/jpeg;base64,' + img.resize({ width: Math.min(520, sz.width), quality: 'good' }).toJPEG(70).toString('base64') };
    resolve(tab.thumb);
  }, 60))).catch(() => null);
}
const HOVER_W = 312, HOVER_SHOT_H = 248, HOVER_TEXT_H = 78;   // including a 12px margin for the card's shadow
function hoverView() {
  clearTimeout(cur.hoverIdle);
  if (cur.hoverView && !cur.hoverView.webContents.isDestroyed()) return cur.hoverView;
  const v = cur.hoverView = new WebContentsView({ webPreferences: { sandbox: true, contextIsolation: true, preload: path.join(__dirname, 'ui', 'hover-preload.js') } });
  v.setBackgroundColor('#00000000');
  v.webContents.loadURL('drift://ui/hover.html');
  return v;
}
function showHover(id, r) {
  if (!settings.tabPreviews || overlay || htmlFullscreen || !win || !win.isFocused()) return;
  const tab = tabs.find(t => t.id === id); if (!tab) return;
  const v = hoverView();
  const loaded = !!tab.view;
  const fresh = tab.thumb && tab.thumb.url === tab.url;
  const wantShot = !isInternal(tab.url) && (loaded || fresh);
  const h = wantShot ? HOVER_SHOT_H : HOVER_TEXT_H;
  const [ww, wh] = win.getContentSize();
  const y = Math.round(Math.max(0, Math.min(wh - h, r.y + r.height / 2 - (wantShot ? 52 : h / 2))));
  v.setBounds({ x: Math.round(Math.min(ww - HOVER_W, r.x + r.width - 6)), y, width: HOVER_W, height: h });
  const sp = splitOf(tab.id);
  const state = !loaded ? 'Sleeping · click to load' : tab.audible ? (tab.muted ? 'Muted' : 'Playing audio') : tab.id === activeId ? 'Current tab' : sp ? 'In split view' : gridOf(tab.id) ? 'In the multiviewer' : '';
  const send = (shot, waiting) => { if (!v.webContents.isDestroyed()) v.webContents.send('show', { id, title: tab.title || hostOf(tab.url) || 'New Tab', sub: [hostOf(tab.url) || (isInternal(tab.url) ? 'Drift' : ''), state].filter(Boolean).join(' · '),
    favicon: tab.favicon || '', shot, waiting, dark: isDark() }); };
  // A tab on screen (the current one, or its split partner) gets a fresh picture; others show
  // the one taken when you last left them.
  const onScreen = loaded && (tab.id === activeId || (!!sp && sp === splitOf(activeId)) || (!!gridOf(tab.id) && gridOf(tab.id) === gridOf(activeId)));
  const go = () => {
    send(fresh ? tab.thumb.data : null, wantShot && !fresh);
    if (onScreen && wantShot) captureThumb(tab).then(t => { if (t && cur.hoverId === id) send(t.data, false); });
  };
  if (v.webContents.isLoading()) v.webContents.once('did-finish-load', go); else go();
  cur.hoverId = id;
  if (!cur.hoverShown) { cur.hoverShown = true; restack(); }
}
function hideHover() {
  if (!cur || !cur.hoverShown) return;
  cur.hoverShown = false; cur.hoverId = null;
  try { win.contentView.removeChildView(cur.hoverView); } catch {}
  clearTimeout(cur.hoverIdle);
  cur.hoverIdle = setTimeout(inThisWin(() => { if (cur.hoverShown || !cur.hoverView) return; try { cur.hoverView.webContents.close(); } catch {} cur.hoverView = null; }), 60000);
}

// Open or close the side panel; with a url, show that site in it (and open it).
function sideTabFor(url) {
  return { id: nextTabId++, wid: cur.id, url, title: '', favicon: faviconStore[hostOf(url)] || '',
    pinned: false, view: null, loading: false, audible: false, muted: false, volume: 1, hadAudio: false,
    blocked: 0, lastActive: Date.now(), crashed: false, side: true };
}
function setSidePanel(open, url, opts = {}) {
  if (!cur) return;
  cur.side = cur.side || { open: false, tab: null };
  if (url !== undefined) {
    url = String(url || '').trim();
    // The AI panel and extensions' panels: shown, but not saved as your side panel site.
    const ai = /^drift:\/\/ai\//.test(url) || /^chrome-extension:\/\/[a-p]{32}\//.test(url);
    if (url && !ai && !/^https?:\/\//i.test(url)) url = /^([^\s/]+\.[^\s/]+|localhost|[^\s/]+:\d+)(\/\S*)?$/i.test(url) ? 'https://' + url : '';
    if (url) {
      if (!cur.private && !ai && !opts.temp) { settings.sidePanel.url = url; saveSettings(); }
      if (cur.side.tab && cur.side.tab.view) { cur.side.tab.url = url; loadIn(cur.side.tab.view.webContents, url); }
      else { if (cur.side.tab) destroyView(cur.side.tab); cur.side.tab = sideTabFor(url); }
    }
  }
  cur.side.open = !!open;
  cur.side.editing = false;
  if (cur.side.open && !cur.side.tab && settings.sidePanel.url) cur.side.tab = sideTabFor(settings.sidePanel.url);
  // Closed: the site is unloaded (it shouldn't keep playing or using memory out of sight).
  if (!cur.side.open && cur.side.tab) { destroyView(cur.side.tab); cur.side.tab = null; }
  layout(); push(); saveSession();
}
function sideState() {
  const sd = cur && cur.side; if (!sd || !sd.open) return null;
  const t = sd.tab, wc = t && t.view && !t.view.webContents.isDestroyed() ? t.view.webContents : null;
  return { url: t ? t.url : '', title: t ? (t.title || hostOf(t.url)) : '', favicon: t ? t.favicon : '', loading: !!(t && t.loading),
    canBack: !!(wc && wc.navigationHistory.canGoBack()), saved: settings.sidePanel.url, editing: !!sd.editing, ai: !!(t && /^drift:\/\/ai\//.test(t.url)) };
}

// ---------------------------------------------------------------------------
// Glance: Alt+click a link to preview it floating over the page. Expand turns it into a tab;
// Esc, the close button or a click beside it closes it. The preview is a tab that isn't in the
// tab list yet (cur.glance = { tab, frame }); `frame` draws the dimmed backdrop and its buttons.
// ---------------------------------------------------------------------------
function openGlance(url, opener) {
  if (!/^https?:/i.test(url || '')) return;
  const g = cur.glance;
  if (g) { g.tab.url = url; if (g.tab.view) loadIn(g.tab.view.webContents, url); sendGlance(); return; }
  if (htmlFullscreen) return;
  const tab = {
    id: nextTabId++, wid: cur.id, url, title: '', favicon: faviconStore[hostOf(url)] || '',
    pinned: false, view: null, loading: false, audible: false, muted: false, volume: 1, hadAudio: false,
    blocked: 0, lastActive: Date.now(), crashed: false, glance: true, openerId: opener ? opener.id : null,
  };
  const frame = glanceFrame();
  cur.glance = { tab, frame };
  ensureView(tab);
  layout();
  focusPage();
}
// The backdrop page is kept for a while after a preview closes (and made as soon as Alt is
// pressed in a page), so a preview doesn't wait for it to load.
function glanceFrame() {
  clearTimeout(cur.glanceFrameIdle);
  let f = cur.glanceFrame;
  if (f && !f.webContents.isDestroyed()) return f;
  f = cur.glanceFrame = new WebContentsView({ webPreferences: { sandbox: true, contextIsolation: true, preload: path.join(__dirname, 'ui', 'glance-preload.js') } });
  f.setBackgroundColor('#00000000');
  f.webContents.loadURL('drift://ui/glance.html');
  f.webContents.on('did-finish-load', inThisWin(sendGlance));
  return f;
}
function releaseGlanceFrame(f) {
  try { win.contentView.removeChildView(f); } catch {}
  if (!f.webContents.isDestroyed()) f.webContents.send('glance-hide');
  clearTimeout(cur.glanceFrameIdle);
  cur.glanceFrameIdle = setTimeout(inThisWin(() => {
    if (cur.glance || cur.glanceFrame !== f) return;
    try { f.webContents.close(); } catch {}
    cur.glanceFrame = null;
  }), 120000);
}
function glanceCard(r) {
  const mx = Math.max(20, Math.round(r.width * 0.06));
  return { x: r.x + mx, y: r.y + 52, width: Math.max(200, r.width - mx * 2), height: Math.max(150, r.height - 52 - 20) };
}
function sendGlance() {
  const g = cur && cur.glance; if (!g || g.frame.webContents.isDestroyed()) return;
  const r = contentRect(), c = glanceCard(r);
  g.frame.webContents.send('glance', { card: { x: c.x - r.x, y: c.y - r.y, width: c.width, height: c.height },
    title: g.tab.title, url: g.tab.url, loading: g.tab.loading, dark: isDark(), accent: accentColor() });
}
function closeGlance() {
  const g = cur && cur.glance; if (!g) return;
  cur.glance = null;
  destroyView(g.tab);
  releaseGlanceFrame(g.frame);
  layout(); focusPage();
}
function expandGlance() {
  const g = cur && cur.glance; if (!g) return;
  cur.glance = null;
  releaseGlanceFrame(g.frame);
  const tab = g.tab;
  tab.glance = false;
  if (settings.wsList.length) tab.ws = curWs();
  if (tab.view) tab.view.setBorderRadius(pageRadius(tab));
  const i = tabs.findIndex(t => t.id === activeId);
  tabs.splice(i >= 0 ? i + 1 : tabs.length, 0, tab);
  if (tab.openerId && !tabs.some(t => t.id === tab.openerId)) tab.openerId = null;
  activate(tab.id);
}

// Is this tab on screen in its window (the active one, or shown with it in split view or the multiviewer)?
function tabOnScreen(tab) {
  const c = ctxOfTab(tab); if (!c) return false;
  const prev = cur; if (c !== cur) useWin(c);
  try { const sp = splitOf(tab.id), g = gridOf(tab.id); return tab.id === activeId || !!(sp && sp === splitOf(activeId)) || !!(g && g === gridOf(activeId)); }
  finally { if (prev && prev !== cur && windows.includes(prev)) useWin(prev); }
}
function tabToast(tab, o) { const c = ctxOfTab(tab), u = c && c.ui; if (u && !u.webContents.isDestroyed()) u.webContents.send('toast', o); }
function showErrorPage(wc, url, code, desc) {
  const msg = {
    '-105': "This site can't be found", '-106': "You're offline",
    '-102': 'The site refused to connect', '-118': 'The site took too long to respond',
    '-137': "This site can't be found", '-200': 'Your connection is not private',
  }[String(code)] || "This page couldn't load";
  const html = `<!doctype html><meta charset=utf-8><title>${escapeHtml(hostOf(url))}</title>
  <style>html{color-scheme:light dark}body{font:15px/1.5 "Segoe UI",system-ui,sans-serif;display:grid;place-items:center;min-height:100vh;margin:0;background:Canvas;color:CanvasText}
  main{max-width:520px;padding:32px}h1{font-size:22px;margin:0 0 8px}p{opacity:.7;margin:0 0 4px;word-break:break-all}code{opacity:.5;font-size:12px}
  a{display:inline-block;margin-top:20px;padding:9px 18px;border-radius:999px;background:${settings.accent};color:#fff;text-decoration:none;font-weight:600}</style>
  <main><h1>${msg}</h1><p>${escapeHtml(url)}</p><code>${escapeHtml(desc)} (${code})</code><br><a href="${escapeHtml(url)}">Try again</a></main>
  <script>addEventListener('online', () => location.reload())</script>`;
  wc.executeJavaScript(`document.open();document.write(${JSON.stringify(html)});document.close();`).catch(() => {});
}
function escapeHtml(s) { return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }

function refreshNewTabs() {
  for (const t of allTabs()) if (t.view && t.url.startsWith(NEWTAB)) t.view.webContents.reload();
}

function activate(id, opts = {}) {
  const tab = tabs.find(t => t.id === id);
  if (!tab) return;
  if (cur && cur.glance) closeGlance();
  if (cur && cur.hoverShown) hideHover();
  if (wsOn() && !tab.pinned && tab.ws && tab.ws !== curWs()) cur.ws = tab.ws;   // a tab in another workspace: go there
  const prev = activeTab();
  if (prev && prev !== tab && findOpen) closeFind();
  // Leaving a tab that was showing a video (or anything) fullscreen: end its fullscreen, or
  // the next tab would be drawn edge to edge with no way back but F11.
  if (htmlFullscreen && prev !== tab) {
    htmlFullscreen = false;
    if (win && !win.isDestroyed()) win.setFullScreen(false);
    if (prev && prev.view && !prev.view.webContents.isDestroyed()) prev.view.webContents.executeJavaScript('document.fullscreenElement && document.exitFullscreen()', true).catch(() => {});
  }
  if (prev && prev !== tab && prev.view && settings.tabPreviews) captureThumb(prev);   // its picture for tab previews, before it's hidden
  activeId = id;
  tab.lastActive = Date.now();
  if (!tab.view) ensureView(tab);
  if (extensions) { try { extensions.selectTab(tab.view.webContents); } catch {} }
  if (tab.crashed) { tab.crashed = false; tab.view.webContents.reload(); }
  else if (tab.url.startsWith(NEWTAB) && prev !== tab && !tab.view.webContents.isLoading()) tab.view.webContents.reload(); // fresh top sites
  layout();
  // noFocus: the tab was pressed in the sidebar and may be about to be dragged; moving focus
  // into the page now would cancel the drag. The sidebar asks for focus on release instead.
  if (overlay !== 'palette' && !opts.noFocus) focusPage();
  push(); saveSession();
}

function closeTab(id, opts = {}) {
  const i = tabs.findIndex(t => t.id === id);
  if (i < 0) return;
  const tab = tabs[i];
  if (tab.pinned && !opts.remove) { unloadEssential(tab); return; }
  if (!isInternal(tab.url) && !isPrivateTab(tab) && !opts.tidy) {
    closedTabs.push({ url: tab.url, title: tab.title, favicon: tab.favicon, index: i, ws: tab.ws, folder: tab.folder || null, hist: tabHist(tab, 25) });
    if (closedTabs.length > 25) closedTabs.shift();
  }
  const sp = splitOf(id), g = gridOf(id);
  const partner = sp ? (sp.a === id ? sp.b : sp.a) : g ? g.ids.find(x => x !== id) : null;
  dropLayout(id);
  tabs.splice(i, 1);
  destroyView(tab);
  if (activeId === id && partner && tabs.some(t => t.id === partner)) { activate(partner); }
  else if (activeId === id) {
    // The next tab in the same place (and the same workspace); an Essential only if nothing else.
    const vis = (t) => t && !t.pinned && inWs(t);
    const open = (t) => vis(t) && !folded(t);
    const after = tabs.slice(i).find(open) || tabs.slice(i).find(vis), before = [...tabs.slice(0, i)].reverse().find(open) || [...tabs.slice(0, i)].reverse().find(vis);
    const next = (tabs.slice(i).find(open) || [...tabs.slice(0, i)].reverse().find(open)) || after || before || (wsOn() ? null : tabs[0]);
    if (next) activate(next.id);
    else if (wsOn() && tabs.length) { activeId = null; createTab(NEWTAB); }
    else if (windows.length > 1) { activeId = null; cur.closingEmpty = true; const w = win; setImmediate(() => { if (w && !w.isDestroyed()) w.close(); }); }   // its last tab: close this window
    else { activeId = null; createTab(NEWTAB); }
  }
  layout(); push(); saveSession();
}

// Is a video playing on this page (in any of its frames)? Square corners while one is.
const VIDEO_ON_JS = `Array.prototype.some.call(document.querySelectorAll('video'), v => !v.paused && !v.ended && v.readyState > 1 && v.videoWidth > 0)`;
async function checkVideo(tab) {
  const view = tab && tab.view;
  if (!view || !view.webContents || view.webContents.isDestroyed()) return;
  if (!tab.videoOn && !(floating() && Number(settings.corners) > 0)) return;   // no rounded corners to square
  let on = false;
  try {
    const frames = view.webContents.mainFrame.framesInSubtree;
    on = (await Promise.all(frames.map(f => f.executeJavaScript(VIDEO_ON_JS).catch(() => false)))).some(v => v === true);
  } catch {}
  if (tab.view !== view || tab.videoOn === on) return;
  tab.videoOn = on;
  try { view.setBorderRadius(pageRadius(tab)); } catch {}
}

function destroyView(tab) {
  if (!tab || !tab.view) return;
  const view = tab.view;
  tab.view = null;                       // first, so re-entrant calls are no-ops
  const wc = view.webContents;           // undefined once the page has already gone
  if (wc) {
    for (const [id, t] of wcToTab) if (t === tab) wcToTab.delete(id);
    if (extensions && !wc.isDestroyed()) { try { extensions.removeTab(wc); } catch {} }
  }
  const owner = ctxOfTab(tab) || cur;
  try { (owner && owner.win || win).contentView.removeChildView(view); } catch {}
  if (wc && !wc.isDestroyed()) wc.close();
  tab.loading = false; tab.audible = false; tab.videoOn = false;
}

function reopenClosed() {
  const c = closedTabs.pop();
  if (!c) return;
  if (c.window) { createWindow({ snapshot: { ...c.window, bounds: c.window.bounds } }); return; }
  // Into its workspace if that still exists, with its back/forward history.
  if (c.ws && wsOn() && settings.wsList.some(w => w.id === c.ws) && c.ws !== curWs()) cur.ws = c.ws;
  createTab(c.url, { title: c.title, favicon: c.favicon, index: Math.min(c.index, tabs.length), ws: c.ws, hist: c.hist, folder: c.folder && folderOf(c.folder) ? c.folder : null });
}

// Is this tab tucked inside a folded-away folder (and not the one you're on)?
function folded(t) { const f = t && t.folder && folderOf(t.folder); return !!(f && f.collapsed && t.id !== activeId); }
function cycle(dir) {
  const list = tabs.filter(t => inWs(t) && !folded(t));
  if (!list.length) return;
  const i = list.findIndex(t => t.id === activeId);
  activate(list[(i + dir + list.length) % list.length].id);
}

// ---------------------------------------------------------------------------
// Workspaces (Settings → Workspaces): separate sets of tabs (Personal, Work…) you switch
// between at the top of the sidebar; Essentials are shared by all of them. Each tab belongs
// to one (tab.ws); each window shows one at a time (cur.ws). The list is in settings.wsList.
// ---------------------------------------------------------------------------
const wsOn = () => !!settings.workspaces && settings.wsList.length > 0;
const curWs = () => (cur && settings.wsList.some(w => w.id === cur.ws)) ? cur.ws : (settings.wsList[0] || {}).id;
// Shown in this window right now: Essentials, and the current workspace's tabs.
function inWs(t) { return !wsOn() || t.pinned || (t.ws || settings.wsList[0].id) === curWs(); }
function ensureWorkspaces() {
  if (settings.wsList.length) return;
  settings.wsList = [{ id: 'w' + Date.now().toString(36), name: 'Personal', icon: '🏠' }];
  saveSettings();
}
function switchWs(id) {
  if (!settings.wsList.some(w => w.id === id)) return;
  if (cur.glance) closeGlance();
  cur.ws = id;
  const act = activeTab();
  if (!act || !inWs(act) || act.pinned) {
    const mine = tabs.filter(t => !t.pinned && inWs(t)).sort((a, b) => (b.lastActive || 0) - (a.lastActive || 0));
    if (mine.length) activate(mine[0].id); else createTab(NEWTAB);
  }
  layout(); push(); saveSession();
}
function addWorkspace(name, icon) {
  ensureWorkspaces();
  const w = { id: 'w' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5), name: String(name || 'Workspace').slice(0, 40), icon: String(icon || '').slice(0, 8) };
  settings.wsList.push(w); saveSettings();
  switchWs(w.id);
  return w;
}
function editWorkspace(id, name, icon) {
  const w = settings.wsList.find(x => x.id === id); if (!w) return;
  if (name) w.name = String(name).slice(0, 40);
  w.icon = String(icon || '').slice(0, 8);
  saveSettings(); push();
}
async function deleteWorkspace(id) {
  if (settings.wsList.length < 2) return;
  const w = settings.wsList.find(x => x.id === id); if (!w) return;
  const dctx = cur;
  const mine = allTabs().filter(t => !t.pinned && t.ws === id);
  if (mine.length) {
    const r = await askBox(win, { type: 'warning', buttons: ['Delete', 'Cancel'], defaultId: 1, cancelId: 1, noLink: true,
      message: `Delete the workspace “${w.name}”?`, detail: `Its ${mine.length} tab${mine.length === 1 ? '' : 's'} will close.` });
    if (r.response !== 0) return;
  }
  settings.wsList = settings.wsList.filter(x => x.id !== id); saveSettings();
  forEachWin(() => {
    for (const t of tabs.filter(t => !t.pinned && t.ws === id)) {
      dropLayout(t.id);
      tabs.splice(tabs.indexOf(t), 1); destroyView(t);
    }
    if (cur.ws === id || !settings.wsList.some(x => x.id === cur.ws)) { cur.ws = settings.wsList[0].id; activeId = null; switchWs(cur.ws); }
  });
  if (windows.includes(dctx)) useWin(dctx);
  push(); saveSession();
}
function moveTabToWs(tab, id) {
  if (!tab || tab.pinned || !settings.wsList.some(w => w.id === id) || tab.ws === id) return;
  dropLayout(tab.id);
  tab.ws = id; tab.folder = null;
  if (tab.id === activeId) {
    const mine = tabs.filter(t => t !== tab && !t.pinned && inWs(t)).sort((a, b) => (b.lastActive || 0) - (a.lastActive || 0));
    if (mine.length) activate(mine[0].id); else createTab(NEWTAB);
  }
  layout(); push(); saveSession();
}
function setWorkspacesOn(on) {
  if (on) {
    ensureWorkspaces();
    const first = settings.wsList[0].id;
    forEachWin(() => { if (!settings.wsList.some(w => w.id === cur.ws)) cur.ws = first; for (const t of tabs) if (!t.pinned && !settings.wsList.some(w => w.id === t.ws)) t.ws = first; });
  }
  forEachWin(() => { const a = activeTab(); if (a && !inWs(a)) switchWs(curWs()); else layout(); });
  push(); saveSession();
}

// ---------------------------------------------------------------------------
// Essentials (like Zen's): your always-there sites, as icon tiles at the top of the sidebar.
// One list for all windows, saved on its own (essentials.json), so it survives restarts,
// closed windows and "Reopen tabs on startup" being off. Each window has its own tab for each
// Essential (tab.pinned, tab.ess = the entry's id), asleep until clicked. Closing one only
// unloads it and takes it back to its site; it stays until removed from Essentials.
// ---------------------------------------------------------------------------
const essOf = (tab) => tab && tab.pinned ? essentials.find(e => e.id === tab.ess) || null : null;
function newEssId() { return 'e' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6); }
function essRecord(url, title, favicon) {
  return { id: newEssId(), url, title: title || hostOf(url), favicon: (favicon || faviconStore[hostOf(url)] || '').length < 12000 ? (favicon || faviconStore[hostOf(url)] || '') : '' };
}
// Make this window's Essentials match the list: add missing ones (asleep), drop removed ones,
// keep them in order at the top.
function syncWinEssentials() {
  if (cur && cur.private) return;   // (signed-in sites: not in private windows)
  for (const t of tabs.filter(t => t.pinned && !essentials.some(e => e.id === t.ess))) {
    if (t.id === activeId) { const next = tabs.find(x => x !== t && !x.pinned) || tabs.find(x => x !== t); if (next) activate(next.id); }
    dropLayout(t.id);
    tabs.splice(tabs.indexOf(t), 1); destroyView(t);
  }
  for (const e of essentials) {
    let t = tabs.find(x => x.pinned && x.ess === e.id);
    if (!t) { t = createTab(e.url, { pinned: true, lazy: true, activate: false, title: e.title, favicon: e.favicon }); t.ess = e.id; }
    t.home = e.url; t.homeTitle = e.title;
    if (!t.view) { t.url = e.url; t.title = e.title; if (e.favicon) t.favicon = e.favicon; }
  }
  const pinned = essentials.map(e => tabs.find(x => x.pinned && x.ess === e.id)).filter(Boolean);
  const rest = tabs.filter(t => !pinned.includes(t));
  tabs.splice(0, tabs.length, ...pinned, ...rest);
}
function essentialsChanged() {
  saveEssentials();
  forEachWin(() => { syncWinEssentials(); layout(); });
  push(); saveSession();
}
// Add a site to Essentials (at `index`, or the end). From this window's tab `tab` if given
// (it becomes the Essential and stays loaded), else from an address.
function addEssential(url, index, tab) {
  if (!/^(https?|file):/i.test(url || '')) return null;
  const rec = essRecord(url, tab ? tab.title : '', tab ? tab.favicon : '');
  const at = index == null ? essentials.length : Math.max(0, Math.min(index, essentials.length));
  essentials.splice(at, 0, rec);
  if (tab) { tab.pinned = true; tab.ess = rec.id; tab.home = url; tab.homeTitle = rec.title; }
  essentialsChanged();
  return rec;
}
function removeEssential(id) {
  const tab = tabs.find(t => t.pinned && t.ess === id);
  essentials = essentials.filter(e => e.id !== id);
  // In this window it stays open as a normal tab, at the top of the list.
  if (tab) { tab.pinned = false; tab.ess = null; tab.home = null; tab.homeTitle = null; }
  essentialsChanged();
}
function unloadEssential(tab) {
  const others = tabs.filter(t => t !== tab);
  dropLayout(tab.id);
  if (tab.id === activeId) {
    const next = [...others].sort((a, b) => (b.lastActive || 0) - (a.lastActive || 0)).find(t => !t.pinned) || others.find(t => t.view) || null;
    if (next) activate(next.id); else { createTab(NEWTAB); }
  }
  destroyView(tab);
  tab.sleepHistory = null;
  const e = essOf(tab);
  if (e) { tab.url = e.url; tab.title = e.title; tab.favicon = e.favicon || faviconStore[hostOf(e.url)] || tab.favicon; }
  layout(); push(); saveSession();
}
// An Essential showing its own site keeps the list's title and icon up to date.
function noteEssentialLook(tab) {
  const e = essOf(tab); if (!e || hostOf(tab.url) !== hostOf(e.url)) return;
  const fav = (tab.favicon || '').length < 12000 ? tab.favicon || '' : e.favicon;
  if (e.title === (tab.title || e.title) && e.favicon === fav) return;
  e.title = tab.title || e.title; e.favicon = fav; saveEssentials();
  for (const t of allTabs()) if (t !== tab && t.pinned && t.ess === e.id && !t.view) { t.title = e.title; t.favicon = e.favicon; }
}
// Startup: read the list. The first time (updating from before 1.19.1), pinned tabs saved in
// the session become the Essentials.
function loadEssentials() {
  const saved = readJSON('essentials.json', null);
  if (Array.isArray(saved)) { essentials = saved.filter(e => e && typeof e.url === 'string' && e.id); return; }
  const sess = readJSON('session.json', null);
  const wins = sess ? (Array.isArray(sess.windows) && sess.windows.length ? sess.windows : [sess]) : [];
  const seen = new Set();
  for (const w of wins) for (const t of (w && w.tabs) || []) {
    if (!t.pinned) continue;
    const url = t.home || t.url;
    if (!/^(https?|file):/i.test(url) || seen.has(url)) continue;
    seen.add(url); essentials.push(essRecord(url, t.homeTitle || t.title, t.favicon));
  }
  writeJSON('essentials.json', essentials);
}

function moveTab(id, toIndex, pinned, folder) {
  const i = tabs.findIndex(t => t.id === id);
  if (i < 0) return;
  // Into, out of or within Essentials: change the shared list (every window follows).
  if (pinned === true || (pinned === undefined && tabs[i].pinned)) {
    const tab = tabs[i];
    const essIdx = Math.max(0, Math.min(toIndex, essentials.length));
    if (!tab.pinned) { if (/^(https?|file):/i.test(tab.url)) addEssential(tab.url, essIdx, tab); return; }
    const from = essentials.findIndex(e => e.id === tab.ess); if (from < 0) return;
    const [rec] = essentials.splice(from, 1);
    essentials.splice(Math.min(essIdx, essentials.length), 0, rec);
    essentialsChanged();
    return;
  }
  if (pinned === false && tabs[i].pinned) {
    const tab = tabs[i];
    removeEssential(tab.ess);
    const j = tabs.indexOf(tab); tabs.splice(j, 1);
    const pc = tabs.filter(t => t.pinned).length;
    tabs.splice(Math.max(pc, Math.min(toIndex, tabs.length)), 0, tab);
    push(); saveSession();
    return;
  }
  const [tab] = tabs.splice(i, 1);
  const pinnedCount = tabs.filter(t => t.pinned).length;
  // Keep pinned tabs grouped at the top.
  let idx = Math.max(0, Math.min(toIndex, tabs.length));
  if (tab.pinned) idx = Math.min(idx, pinnedCount);
  else idx = Math.max(idx, pinnedCount);
  tabs.splice(idx, 0, tab);
  // Its folder: the one the sidebar says it was dropped in, or (from elsewhere) the one it now
  // sits inside; a tab still next to its own folder's tabs stays in it.
  if (!tab.pinned) {
    if (folder !== undefined) tab.folder = folder && folderOf(folder) ? folder : null;
    else {
      const p = tabs[idx - 1], n = tabs[idx + 1];
      if (!(tab.folder && ((p && p.folder === tab.folder) || (n && n.folder === tab.folder)))) tab.folder = p && n && p.folder && p.folder === n.folder ? p.folder : null;
    }
  }
  tidyFolders();
  push(); saveSession();
}

// ---------------------------------------------------------------------------
// Tab folders: named, coloured groups in the tab list that fold away. Per window
// (cur.folders); a tab names its folder (tab.folder); a folder's tabs always sit together.
// A folder whose last tab closes goes with it.
// ---------------------------------------------------------------------------
const FOLDER_COLORS = { blue: '#3b82f6', purple: '#8b5cf6', pink: '#ec4899', red: '#ef4444', orange: '#f97316', yellow: '#eab308', green: '#22c55e', teal: '#14b8a6', grey: '#94a3b8' };
function folderOf(id) { return id && cur && (cur.folders || []).find(f => f.id === id) || null; }
function tidyFolders() {
  if (!cur) return;
  const list = cur.folders || (cur.folders = []);
  for (const t of tabs) if (t.folder && (t.pinned || !list.some(f => f.id === t.folder))) t.folder = null;
  const out = [], done = new Set();
  for (const t of tabs) {
    if (!t.folder) { out.push(t); continue; }
    if (done.has(t.folder)) continue;
    done.add(t.folder);
    for (const x of tabs) if (x.folder === t.folder) out.push(x);
  }
  if (out.some((t, i) => tabs[i] !== t)) tabs.splice(0, tabs.length, ...out);
  if (list.some(f => !done.has(f.id))) cur.folders = list.filter(f => done.has(f.id));
}
function newFolder(tabIds, name) {
  const ids = tabIds.filter(id => { const t = tabs.find(x => x.id === id); return t && !t.pinned; });
  if (!ids.length) return null;
  const used = new Set((cur.folders || []).map(f => f.color));
  const color = Object.keys(FOLDER_COLORS).find(c => !used.has(c)) || 'blue';
  const f = { id: 'f' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), name: name || 'Folder', color, collapsed: false };
  (cur.folders || (cur.folders = [])).push(f);
  // The folder goes where its first tab is; the others join it there.
  const first = tabs.find(t => ids.includes(t.id));
  const rest = tabs.filter(t => ids.includes(t.id) && t !== first);
  for (const t of rest) tabs.splice(tabs.indexOf(t), 1);
  tabs.splice(tabs.indexOf(first) + 1, 0, ...rest);
  for (const t of [first, ...rest]) t.folder = f.id;
  tidyFolders(); push(); saveSession();
  return f;
}
function addToFolder(tab, fid) {
  const f = folderOf(fid); if (!tab || tab.pinned || !f || tab.folder === fid) return;
  tabs.splice(tabs.indexOf(tab), 1);
  let last = -1; tabs.forEach((t, i) => { if (t.folder === fid) last = i; });
  tabs.splice(last + 1, 0, tab); tab.folder = fid;
  tidyFolders(); push(); saveSession();
}
function removeFromFolder(tab) {
  if (!tab || !tab.folder) return;
  const fid = tab.folder; tabs.splice(tabs.indexOf(tab), 1);
  let last = -1; tabs.forEach((t, i) => { if (t.folder === fid) last = i; });
  tabs.splice(last + 1, 0, tab); tab.folder = null;   // just below the folder
  tidyFolders(); push(); saveSession();
}
function editFolder(fid, patch) {
  const f = folderOf(fid); if (!f) return;
  if (typeof patch.name === 'string') f.name = patch.name.trim().slice(0, 40) || f.name;
  if (patch.color && FOLDER_COLORS[patch.color]) f.color = patch.color;
  if (patch.collapsed !== undefined) {
    f.collapsed = !!patch.collapsed;
    // Folding away the tab you're on: it stays in view (under the folder) until you leave it.
  }
  push(); saveSession();
}
function ungroupFolder(fid) {
  for (const t of tabs) if (t.folder === fid) t.folder = null;
  tidyFolders(); push(); saveSession();
}
function closeFolder(fid) {
  const ids = tabs.filter(t => t.folder === fid).map(t => t.id);
  if (ids.length >= tabs.filter(t => !t.pinned).length) createTab(NEWTAB, { folder: null });
  ids.forEach(id => closeTab(id));
}
function newTabInFolder(fid) {
  if (!folderOf(fid)) return;
  editFolder(fid, { collapsed: false });
  let last = -1; tabs.forEach((t, i) => { if (t.folder === fid) last = i; });
  createTab(NEWTAB, { index: last + 1, folder: fid });
}
function folderMenu(fid) {
  const f = folderOf(fid); if (!f) return;
  const n = tabs.filter(t => t.folder === fid).length;
  popupMenu([
    { label: 'New tab in folder', click: () => newTabInFolder(fid) },
    { label: 'Rename…', click: () => { if (ui && !ui.webContents.isDestroyed()) ui.webContents.send('folder-edit', fid); } },
    { label: 'Colour', submenu: Object.keys(FOLDER_COLORS).map(c => ({ label: c[0].toUpperCase() + c.slice(1), type: 'radio', checked: f.color === c, click: () => editFolder(fid, { color: c }) })) },
    { label: f.collapsed ? 'Expand' : 'Collapse', click: () => editFolder(fid, { collapsed: !f.collapsed }) },
    { type: 'separator' },
    { label: 'Ungroup (keep the tabs)', click: () => ungroupFolder(fid) },
    { label: `Close folder (${n} tab${n === 1 ? '' : 's'})`, click: () => closeFolder(fid) },
  ]);
}

function togglePin(id) {
  const tab = tabs.find(t => t.id === id);
  if (!tab) return;
  // Pinning puts it at the end of the pinned tabs; unpinning at the top of the others
  // (moveTab keeps each kind grouped, so 0 lands right after the pinned tabs).
  moveTab(id, tab.pinned ? 0 : tabs.filter(t => t.pinned).length, !tab.pinned);
}

// Put background tabs to sleep to save memory (like Brave/Zen tab sleeping).
// With lots of tabs awake, the ones you haven't used for a few minutes sleep sooner, oldest
// first, so only the most recent AWAKE_KEEP stay loaded (on top of the usual sleep timer).
const AWAKE_KEEP = 10, BUSY_SLEEP_MS = 5 * 60000;
function sleepIdleTabs() {
  if (!settings || !settings.sleepTabs) return;
  const now = Date.now(), cutoff = now - settings.sleepMinutes * 60000;
  const awake = [];   // { t, free }: free = may sleep (not on screen, not playing)
  forEachWin(() => {
    for (const t of tabs) {
      if (!t.view) continue;
      const sp = splitOf(t.id), g = gridOf(t.id);
      const shown = t.id === activeId || (sp && sp === splitOf(activeId)) || (g && g === gridOf(activeId));
      awake.push({ t, free: !shown && !t.audible });
    }
  });
  const sleepers = new Set(awake.filter(a => a.free && a.t.lastActive < cutoff).map(a => a.t));
  let extra = awake.length - sleepers.size - AWAKE_KEEP;
  if (extra > 0) {
    for (const a of awake.filter(a => a.free && !sleepers.has(a.t) && a.t.lastActive < now - BUSY_SLEEP_MS).sort((x, y) => x.t.lastActive - y.t.lastActive)) {
      if (extra-- <= 0) break;
      sleepers.add(a.t);
    }
  }
  if (!sleepers.size) return;
  forEachWin(() => {
    for (const t of tabs) {
      if (!sleepers.has(t) || !t.view) continue;
      // Keep its back/forward history for when it wakes (ensureView restores it).
      try { const h = t.view.webContents.navigationHistory; t.sleepHistory = { entries: h.getAllEntries(), index: h.getActiveIndex() }; } catch {}
      destroyView(t);
    }
  });
  push();
}
setInterval(sleepIdleTabs, 60000);

// ---------------------------------------------------------------------------
// Auto tidy (Settings → Tabs & memory): tabs you haven't opened for a day (tidyHours) move out
// of the tab list into "Tidied tabs" at its bottom, with their back/forward history, and come
// back with a click. Never the tab you're on, tabs in split view or the multiviewer, tabs
// playing sound, tabs in folders, Essentials or private windows. Kept in tidied.json.
// ---------------------------------------------------------------------------
const TIDY_KEEP = 150;   // the newest tidied tabs kept
let tidySeq = 0;
const saveTidied = debounceSave(() => writeJSON('tidied.json', tidied), 600);
function tidiedForUi() { return tidied.map(x => ({ id: x.id, url: x.url, title: x.title, favicon: x.favicon, at: x.at, used: x.used })); }
const sendTidied = debounce(() => sendAll('tidied', { items: tidiedForUi(), hours: settings.tidyHours, on: !!settings.autoTidy }), 30);
function tidyOldTabs(manual = false) {
  if (!settings || (!settings.autoTidy && !manual)) return 0;
  const now = Date.now(), cutoff = now - (Number(settings.tidyHours) || 24) * 3600e3;
  let total = 0;
  forEachWin((c) => {
    if (c.private) return;
    const old = tabs.filter(t => {
      if (t.pinned || t.folder || t.audible || t.id === activeId || isInternal(t.url) || !/^(https?|file):/i.test(t.url)) return false;
      if (splitOf(t.id) || gridOf(t.id)) return false;
      return (t.lastActive || now) < cutoff;
    });
    if (!old.length) return;
    const ids = [];
    for (const t of old) {
      const rec = { id: 'td' + now.toString(36) + (tidySeq++).toString(36), url: t.url, title: t.title || '', favicon: (t.favicon || '').length < 12000 ? t.favicon : '',
        at: now, used: t.lastActive || 0, ...(t.ws ? { ws: t.ws } : {}) };
      const hist = tabHist(t, 25); if (hist) rec.hist = hist;
      tidied.unshift(rec); ids.push(rec.id);
      closeTab(t.id, { tidy: true });
    }
    total += ids.length;
    const span = { 12: '12 hours', 24: 'a day', 72: '3 days', 168: 'a week' }[settings.tidyHours] || 'a while';
    if (c.ui && !c.ui.webContents.isDestroyed()) c.ui.webContents.send('toast', { text: `Tidied ${ids.length} tab${ids.length === 1 ? '' : 's'} you haven't opened in ${span}`, icon: 'tidy', ms: 9000, action: { tidyUndo: ids } });
  });
  if (total) { if (tidied.length > TIDY_KEEP) tidied.length = TIDY_KEEP; saveTidied(); sendTidied(); }
  else if (manual && ui && !ui.webContents.isDestroyed()) ui.webContents.send('toast', { text: 'No old tabs to tidy', icon: 'tidy', ms: 2200 });
  return total;
}
setInterval(() => tidyOldTabs(), 30 * 60000);
// Bring tidied tabs back into this window: one (opened) or several (asleep, in their order).
function restoreTidied(ids, open) {
  if (!cur || cur.private || !Array.isArray(ids)) return;   // private windows don't show them
  const want = new Set(ids); const recs = tidied.filter(x => want.has(x.id));
  if (!recs.length) return;
  tidied = tidied.filter(x => !want.has(x.id));
  saveTidied(); sendTidied();
  const single = recs.length === 1 && open !== false;
  [...recs].reverse().forEach((r) => {   // oldest tidied first, so the list reads as it did
    const ws = r.ws && wsOn() && settings.wsList.some(w => w.id === r.ws) ? r.ws : undefined;
    const t = createTab(r.url, { title: r.title, favicon: r.favicon, hist: r.hist, ws, lazy: !single, activate: single });
    t.lastActive = Date.now();
  });
  push(); saveSession();
}
function forgetTidied(ids) {
  const want = new Set(ids === 'all' ? tidied.map(x => x.id) : ids);
  const n = tidied.length; tidied = tidied.filter(x => !want.has(x.id));
  if (tidied.length !== n) { saveTidied(); sendTidied(); }
}

// ---------------------------------------------------------------------------
// Multiviewer: 2–4 tabs on screen at once in one window (cur.grid = { ids, layout, audio }).
//   layout 'grid'  equal tiles (2 side by side; 3 = two on top, one centred below; 4 = 2×2)
//          'focus' the first one big on the left, the others stacked on the right
//   audio  'focus' only the one you've clicked into plays sound;  'all' every one does
// A tab is in a split pair or the multiviewer, never both.
// ---------------------------------------------------------------------------
function gridOf(id) { const g = cur && cur.grid; return g && g.ids.includes(id) ? g : null; }
function gridTabs(g) { return g.ids.map(id => tabs.find(t => t.id === id)).filter(Boolean); }
function gridPanes(g, r) {
  const ts = gridTabs(g), n = ts.length;
  const cell = (x, y, w, h) => ({ x: Math.round(x), y: Math.round(y), width: Math.max(1, Math.round(w)), height: Math.max(1, Math.round(h)) });
  if (g.layout === 'focus' && n > 1) {
    const bw = (r.width - GAP) * (n === 2 ? 0.7 : 0.66), sw = r.width - GAP - bw, sh = (r.height - GAP * (n - 2)) / (n - 1);
    return ts.map((tab, i) => ({ tab, rect: i === 0 ? cell(r.x, r.y, bw, r.height) : cell(r.x + bw + GAP, r.y + (i - 1) * (sh + GAP), sw, sh) }));
  }
  if (n <= 2) { const w = (r.width - GAP) / 2; return ts.map((tab, i) => ({ tab, rect: cell(r.x + i * (w + GAP), r.y, w, r.height) })); }
  const w = (r.width - GAP) / 2, h = (r.height - GAP) / 2;
  return ts.map((tab, i) => {
    const row = Math.floor(i / 2), col = i % 2;
    const x = n === 3 && i === 2 ? r.x + (r.width - w) / 2 : r.x + col * (w + GAP);
    return { tab, rect: cell(x, r.y + row * (h + GAP), w, h) };
  });
}
// Sound in the multiviewer: with 'focus', the others are kept quiet (their own mute stays as set).
function applyGridAudio() {
  for (const t of tabs) {
    if (!t.view || t.view.webContents.isDestroyed()) continue;
    const g = gridOf(t.id), shown = g && g === gridOf(activeId);
    const quiet = !!(shown && g.audio === 'focus' && t.id !== activeId);
    if (t.gridQuiet === quiet) continue;
    t.gridQuiet = quiet;
    try { t.view.webContents.setAudioMuted(t.muted || quiet); } catch {}
  }
}
function addToGrid(id) {
  const base = activeTab(); const t = tabs.find(x => x.id === id);
  if (!base || !t || t.pinned) return;
  let g = cur.grid;
  if (!g || !g.ids.includes(base.id)) {
    // A new multiviewer starts from the tab you're on (one already running is replaced).
    if (g) dissolveGrid(false);
    if (base.pinned || base.id === id) return;
    g = cur.grid = { ids: [base.id], layout: 'grid', audio: 'focus' };
  }
  if (g.ids.includes(id) || g.ids.length >= 4) return;
  for (const x of [base.id, id]) { const sp = splitOf(x); if (sp) splits = splits.filter(y => y !== sp); }
  g.ids.push(id);
  if (base.ws && !t.pinned) t.ws = base.ws;   // one workspace, like a split pair
  if (!t.view) ensureView(t);
  layout(); applyGridAudio(); push(); saveSession();
}
function removeFromGrid(id) {
  const g = gridOf(id); if (!g) return;
  g.ids = g.ids.filter(x => x !== id);
  const t = tabs.find(x => x.id === id);
  if (t && t.view && t.gridQuiet) { t.gridQuiet = false; try { t.view.webContents.setAudioMuted(t.muted); } catch {} }
  if (g.ids.length < 2) { dissolveGrid(false); return; }
  if (id === activeId) activate(g.ids[0]); else { layout(); applyGridAudio(); push(); saveSession(); }
}
function dissolveGrid(redraw = true) {
  const g = cur && cur.grid; if (!g) return;
  cur.grid = null;
  for (const t of tabs) if (t.gridQuiet && t.view) { t.gridQuiet = false; try { t.view.webContents.setAudioMuted(t.muted); } catch {} }
  if (redraw) { layout(); focusPage(); push(); saveSession(); }
}
// Every place a tab leaves the window, workspace or Essentials: out of its split or multiviewer.
function dropLayout(id) {
  const sp = splitOf(id); if (sp) splits = splits.filter(x => x !== sp);
  const g = gridOf(id);
  if (g) { g.ids = g.ids.filter(x => x !== id); if (g.ids.length < 2) dissolveGrid(false); }
}
function gridMenuItems(t) {
  const g = gridOf(t.id);
  if (!g) return [];
  return [
    { label: 'Multiviewer', enabled: false },
    { label: 'Equal tiles', type: 'radio', checked: g.layout === 'grid', click: () => { g.layout = 'grid'; layout(); saveSession(); } },
    { label: 'One big, others small', type: 'radio', checked: g.layout === 'focus', click: () => { g.layout = 'focus'; layout(); saveSession(); } },
    ...(g.ids[0] !== t.id ? [{ label: 'Make this one the big one', click: () => { g.ids = [t.id, ...g.ids.filter(x => x !== t.id)]; g.layout = 'focus'; layout(); push(); saveSession(); } }] : []),
    { type: 'separator' },
    { label: 'Sound from the selected one only', type: 'radio', checked: g.audio === 'focus', click: () => { g.audio = 'focus'; applyGridAudio(); push(); saveSession(); } },
    { label: 'Sound from all of them', type: 'radio', checked: g.audio === 'all', click: () => { g.audio = 'all'; applyGridAudio(); push(); saveSession(); } },
    { type: 'separator' },
    ...(g.ids.length < 4 ? [{ label: 'Add a tab', submenu: tabs.filter(o => !o.pinned && !g.ids.includes(o.id) && inWs(o)).sort((a, b) => b.lastActive - a.lastActive).slice(0, 12)
      .map(o => ({ label: (o.title || hostOf(o.url) || 'New Tab').slice(0, 60), click: () => addToGrid(o.id) })).concat([{ type: 'separator' }, { label: 'New tab', click: () => { const n = createTab(NEWTAB, { activate: false, openerId: t.id }); addToGrid(n.id); activate(n.id); ui.webContents.send('palette', { newTab: false }); } }]) }] : []),
    { label: 'Remove this tab from the multiviewer', click: () => removeFromGrid(t.id) },
    { label: 'Close multiviewer (keep the tabs)', click: () => dissolveGrid() },
  ];
}

// ---------------------------------------------------------------------------
// Split view
// ---------------------------------------------------------------------------

function splitWith(otherId) {
  const base = activeTab(); if (!base) return;
  for (const id of [base.id, otherId]) { const old = splitOf(id); if (old) splits = splits.filter(x => x !== old); if (gridOf(id)) removeFromGrid(id); }
  let other;
  if (otherId === 'new') other = createTab(NEWTAB, { activate: false, openerId: base.id });
  else other = tabs.find(t => t.id === otherId);
  if (!other || other.id === base.id) return;
  if (!base.pinned && !other.pinned && base.ws) other.ws = base.ws;   // a split pair lives in one workspace
  // Keep the pair next to each other in the sidebar.
  if (!base.pinned && !other.pinned) {
    tabs.splice(tabs.indexOf(other), 1);
    tabs.splice(tabs.indexOf(base) + 1, 0, other);
  }
  splits.push({ a: base.id, b: other.id, ratio: 0.5, dir: 'row' });
  if (otherId === 'new') {
    activate(other.id);
    ui.webContents.send('palette', { newTab: false });
  } else { layout(); push(); saveSession(); }
}

function unsplit(id = activeId) {
  const sp = splitOf(id); if (!sp) return;
  splits = splits.filter(x => x !== sp);
  layout(); focusPage(); push(); saveSession();
}

function splitMenu(x, y) {
  const t = activeTab(); if (!t) return;
  const sp = splitOf(t.id);
  let items;
  if (gridOf(t.id)) items = gridMenuItems(t);
  else if (sp) {
    items = [
      { label: 'Swap sides', click: () => { [sp.a, sp.b] = [sp.b, sp.a]; layout(); push(); saveSession(); } },
      { type: 'separator' },
      { label: 'Side by side', type: 'radio', checked: sp.dir === 'row', click: () => { sp.dir = 'row'; layout(); saveSession(); } },
      { label: 'Top and bottom', type: 'radio', checked: sp.dir === 'col', click: () => { sp.dir = 'col'; layout(); saveSession(); } },
      { label: 'Equal sizes', click: () => { sp.ratio = 0.5; layout(); saveSession(); } },
      { type: 'separator' },
      { label: 'Close split view', click: () => unsplit() },
    ];
  } else {
    const others = tabs.filter(o => o.id !== t.id).sort((a, b) => b.lastActive - a.lastActive).slice(0, 12);
    items = [
      { label: 'Split view with…', enabled: false },
      { label: 'New tab', accelerator: undefined, click: () => splitWith('new') },
      ...(others.length ? [{ type: 'separator' }] : []),
      ...others.map(o => ({ label: (o.title || hostOf(o.url) || 'New Tab').slice(0, 60), click: () => splitWith(o.id) })),
      ...(!t.pinned ? [{ type: 'separator' }, { label: 'Multiviewer with… (up to 4 tabs)', submenu: others.filter(o => !o.pinned).map(o => ({ label: (o.title || hostOf(o.url) || 'New Tab').slice(0, 60), click: () => addToGrid(o.id) })) }] : []),
    ];
  }
  popupMenu(items, { x: Math.round(x), y: Math.round(y) });
}

// ---------------------------------------------------------------------------
// Favicons: fetched by the browser itself (pages often announce none, or serve icons
// that refuse to load inside another app's UI), cached per site as small data URLs.
// ---------------------------------------------------------------------------

let faviconStore = {};      // host -> data URL
const faviconMem = new Map(); // icon URL -> data URL | null
const saveFavicons = debounceSave(() => {
  const entries = Object.entries(faviconStore);
  if (entries.length > 800) faviconStore = Object.fromEntries(entries.slice(-800));
  writeJSON('favicons.json', faviconStore);
}, 3000);

// Shrink to 32px so icons stay small in memory and on disk (keeps SVG / ICO as-is).
function compactIcon(buf, type) {
  try {
    if (type === 'image/svg+xml') return buf.length < 60000 ? `data:${type};base64,${buf.toString('base64')}` : null;
    const img = nativeImage.createFromBuffer(buf);
    if (!img.isEmpty()) {
      const { width, height } = img.getSize();
      const out = width > 32 || height > 32 ? img.resize({ width: 32, height: 32, quality: 'best' }) : img;
      return out.toDataURL();
    }
  } catch {}
  return buf.length < 60000 ? `data:${type};base64,${buf.toString('base64')}` : null;
}

// Small rolling diagnostic log for icon problems: %APPDATA%\Drift\logs\favicons.log
// Lines are collected and written in the background, never on the browser's main path.
let iconLogBuf = '', iconLogTimer = null;
function iconLog(line) {
  iconLogBuf += `${new Date().toISOString()} ${line}\n`;
  if (iconLogTimer) return;
  iconLogTimer = setTimeout(async () => {
    iconLogTimer = null;
    const text = iconLogBuf; iconLogBuf = '';
    try {
      const dir = file('logs'); await fs.promises.mkdir(dir, { recursive: true });
      const f = path.join(dir, 'favicons.log');
      try { if ((await fs.promises.stat(f)).size > 200000) await fs.promises.rename(f, f + '.old'); } catch {}
      await fs.promises.appendFile(f, text);
    } catch {}
  }, 2000);
}

function withTimeout(promise, ms, what) {
  let t; return Promise.race([promise, new Promise((_, rej) => { t = setTimeout(() => rej(new Error(`${what} timed out`)), ms); })]).finally(() => clearTimeout(t));
}

// Try the browser's own session first (same cookies and identity as the page, which bot
// checks like Cloudflare expect), then a clean session without extensions in the way.
let iconSession = null;
async function fetchIconBytes(iconUrl) {
  iconSession = iconSession || session.fromPartition('drift-favicons');
  iconSession.setUserAgent(chromeUA());
  const attempts = [['browser', session.defaultSession], ['clean', iconSession]];
  let lastErr = '';
  for (const [name, ses] of attempts) {
    try {
      const ctl = new AbortController();
      const r = await withTimeout(ses.fetch(iconUrl, { signal: ctl.signal, headers: { Accept: 'image/avif,image/webp,image/svg+xml,image/png,image/*,*/*;q=0.8' } }), 7000, 'fetch')
        .catch((e) => { ctl.abort(); throw e; });
      if (!r.ok) { lastErr = `${name}:HTTP ${r.status}`; continue; }
      const buf = Buffer.from(await withTimeout(r.arrayBuffer(), 7000, 'read'));
      return { buf, type: (r.headers.get('content-type') || '').split(';')[0].trim().toLowerCase() };
    } catch (e) { lastErr = `${name}:${e.message}`; }
  }
  throw new Error(lastErr);
}

async function fetchFavicon(iconUrl) {
  if (!iconUrl) return null;
  if (iconUrl.startsWith('data:image/')) return iconUrl.length < 60000 ? iconUrl : null;
  if (!/^https?:/.test(iconUrl)) return null;
  if (faviconMem.has(iconUrl)) return faviconMem.get(iconUrl);
  let out = null, why = '';
  try {
    let { buf, type } = await fetchIconBytes(iconUrl);
    const head = buf.subarray(0, 64).toString('latin1');
    if (!type.startsWith('image/')) {
      // Servers often mislabel icons; sniff the bytes.
      type = head.startsWith('\x89PNG') ? 'image/png' : head.startsWith('\x00\x00\x01\x00') ? 'image/x-icon'
        : head.startsWith('GIF8') ? 'image/gif' : head.startsWith('\xff\xd8') ? 'image/jpeg'
        : /^\s*(<\?xml[^>]*>\s*)?<svg/i.test(head) ? 'image/svg+xml' : (head.slice(8, 12) === 'WEBP' ? 'image/webp' : '');
    }
    const looksLikeHtml = type !== 'image/svg+xml' && /^\s*<(!doctype|html)/i.test(head);
    if (!type || looksLikeHtml) why = `not an image (${type || 'unknown'})`;
    else if (!buf.length || buf.length >= 2000000) why = `bad size ${buf.length}`;
    else { out = compactIcon(buf, type); if (!out) why = 'could not decode'; }
  } catch (e) { why = e.message; }
  if (!out) iconLog(`miss ${iconUrl.slice(0, 160)} — ${why}`);
  faviconMem.set(iconUrl, out);
  if (faviconMem.size > 300) faviconMem.delete(faviconMem.keys().next().value);   // keep the cache small (oldest out)
  if (!out) setTimeout(() => faviconMem.delete(iconUrl), 10 * 60 * 1000);   // retry later
  return out;
}

// Icon links declared in the page, best first (sized near 32px, then SVG, then others).
const ICON_SCAN = `(() => {
  const links = [...document.querySelectorAll('link[rel]')].filter(l => /(^|\\s)(icon|shortcut icon|apple-touch-icon|apple-touch-icon-precomposed|mask-icon)(\\s|$)/i.test(l.rel) && l.href);
  const score = (l) => {
    const rel = l.rel.toLowerCase(); let sc = rel.includes('apple-touch') ? 50 : rel.includes('mask-icon') ? 80 : 0;
    const m = /(\\d+)x(\\d+)/.exec(l.sizes ? String(l.sizes.value || l.getAttribute('sizes') || '') : '');
    if (m) sc += Math.abs(Number(m[1]) - 32) / 4; else if (/svg/.test(l.type || l.href)) sc += 2; else sc += 5;
    return sc;
  };
  return links.sort((a, b) => score(a) - score(b)).map(l => l.href).slice(0, 6);
})()`;

const iconJobs = new WeakMap();
async function resolveTabIcon(tab, wc, hinted) {
  const pageUrl = tab.url, host = hostOf(pageUrl);
  if (!host || !/^https?:/.test(pageUrl) || tab.iconHost === host && !hinted.length) return;
  if (iconJobs.get(tab) === host + '|' + hinted.join()) return;
  iconJobs.set(tab, host + '|' + hinted.join());
  let fromPage = [];
  try { if (!wc.isDestroyed()) fromPage = await withTimeout(wc.executeJavaScriptInIsolatedWorld(1999, [{ code: ICON_SCAN }]), 2500, 'page scan') || []; }
  catch (e) { iconLog(`scan ${host} — ${e.message}`); }
  let origin = ''; try { origin = new URL(pageUrl).origin; } catch {}
  const cands = [...new Set([...fromPage, ...hinted, origin + '/favicon.ico',
    `https://icons.duckduckgo.com/ip3/${host}.ico`, `https://www.google.com/s2/favicons?domain=${encodeURIComponent(host)}&sz=32`])];
  let found = false;
  try {
    for (const c of cands) {
      if (hostOf(tab.url) !== host) break;      // tab moved to another site meanwhile
      const data = await fetchFavicon(c);
      if (data && hostOf(tab.url) === host) { tab.iconHost = host; setTabIcon(tab, data); found = true; break; }
    }
  } finally {
    iconJobs.delete(tab);
    if (!found && hostOf(tab.url) === host) iconLog(`NO ICON for ${host} after ${cands.length} tries`);
  }
}

function setTabIcon(tab, data) {
  tab.favicon = data;
  if (tab.pinned) noteEssentialLook(tab);
  const host = hostOf(tab.url);
  if (host && data.length < 60000 && faviconStore[host] !== data && !isPrivateTab(tab)) { faviconStore[host] = data; saveFavicons(); }
  push(); saveSession();
  if (bookmarks) { const b = bookmarks.findByUrl(tab.url); if (b && b.icon !== data && data.length < 40000) { bookmarks.noteIcon(tab.url, data); sendBookmarks(); } }
}

// ---------------------------------------------------------------------------
// Which tab does a request belong to? Electron tells extensions tabId -1 for every
// network request, so extensions like uBlock Origin ask us (see scripts/patch-deps.js).
// ---------------------------------------------------------------------------

const pendingNavs = new Map();   // url -> { wcId, at }
function notePendingNav(url, wcId) {
  pendingNavs.set(url, { wcId, at: Date.now() });
  if (pendingNavs.size > 200) for (const [k, v] of pendingNavs) if (Date.now() - v.at > 30000) pendingNavs.delete(k);
}
const originOf = (u) => { try { return new URL(u).origin; } catch { return ''; } };

const frameTab = new Map();   // Chromium frame-tree node id -> tab webContents id (ids are never reused)
function tabIdForRequest(d) {
  const live = allTabs().filter(t => t.view && !t.view.webContents.isDestroyed());
  // A page load: match the navigation the tab just started.
  if (d.type === 'main_frame') {
    const p = pendingNavs.get(d.url);
    if (p && Date.now() - p.at < 30000) return p.wcId;
    const t = live.find(x => x.view.webContents.getURL() === d.url);
    return t ? t.view.webContents.id : -1;
  }
  // Inside an embedded frame: frame ids are Chromium frame-tree node ids.
  if (d.frameId > 0) {
    const known = frameTab.get(d.frameId);
    if (known && live.some(t => t.view.webContents.id === known)) return known;
    for (const t of live) {
      try {
        const wc = t.view.webContents;
        for (const f of wc.mainFrame.framesInSubtree) frameTab.set(f.frameTreeNodeId, wc.id);   // index every frame seen
        if (frameTab.get(d.frameId) === wc.id) return wc.id;
      } catch {}
    }
    if (frameTab.size > 5000) frameTab.clear();
  }
  // From a tab's top frame: match the requesting site against what each tab shows.
  const origin = d.type === 'port' ? originOf(d.url) : (d.initiator && d.initiator !== 'null' ? d.initiator : '');
  if (!origin) return -1;
  const matches = live.filter(t => originOf(t.view.webContents.getURL()) === origin);
  if (!matches.length) return -1;
  if (d.type === 'port') { const exact = matches.find(t => t.view.webContents.getURL() === d.url); if (exact) return exact.view.webContents.id; }
  const best = matches.find(t => t.id === activeId) || matches.sort((a, b) => b.lastActive - a.lastActive)[0];
  return best.view.webContents.id;
}

// ---------------------------------------------------------------------------
// Navigation helpers
// ---------------------------------------------------------------------------

function navigate(text, inNewTab) {
  const url = toUrl(text);
  const t = activeTab();
  if (inNewTab || !t) { createTab(url); return; }
  if (!t.view) ensureView(t);
  t.url = url;
  // You typed it: a file it leads to downloads, rather than being held as one the page started on its own.
  t.view.webContents.__driftDl = Date.now();
  loadIn(t.view.webContents, url);
  focusPage(); push();
}

function zoom(dir) {
  const t = activeTab(); if (!t || !t.view) return;
  const wc = t.view.webContents;
  const steps = [0.25, 0.33, 0.5, 0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4, 5];
  const cur = wc.getZoomFactor();
  let next = 1;
  if (dir > 0) next = steps.find(s => s > cur + 0.001) || 5;
  else if (dir < 0) next = [...steps].reverse().find(s => s < cur - 0.001) || 0.25;
  wc.setZoomFactor(next);
  // Remembered for the site (Chromium keeps it only until Drift closes).
  const h = hostOf(t.url);
  if (h && /^https?:/.test(t.url)) {
    if (Math.abs(next - 1) < 0.001) delete settings.zoomLevels[h]; else settings.zoomLevels[h] = next;
    const keys = Object.keys(settings.zoomLevels); if (keys.length > 300) delete settings.zoomLevels[keys[0]];
    saveSettings();
  }
  push();
}
// A site you zoomed before opens at that zoom again (after a restart, too).
function applySiteZoom(wc, url) {
  const z = settings.zoomLevels[hostOf(url)];
  if (z && Math.abs(wc.getZoomFactor() - z) > 0.001) wc.setZoomFactor(z);
}

function openFind() {
  if (!activeTab()) return;
  findOpen = true; layout(); ui.webContents.focus(); push();
  ui.webContents.send('find-open');
}
function closeFind() {
  const t = activeTab();
  if (t && t.view) t.view.webContents.stopFindInPage('clearSelection');
  findOpen = false; layout(); focusPage(); push();
}

// ---------------------------------------------------------------------------
// Compact mode (Settings, or Ctrl+Alt+C): the page fills the window. Resting the mouse on the
// window's left edge slides the sidebar out, on the top edge the toolbar and bookmarks bar down;
// they hide again when the mouse moves away. The page covers the edges, so Drift checks where
// the mouse is (about 10 times a second, only while compact mode is on and Drift is in front).
// ---------------------------------------------------------------------------
let compactTimer = null, compactEdge = null;
function updateCompactWatch() {
  if (settings.compact && !compactTimer) compactTimer = setInterval(compactTick, 90);
  else if (!settings.compact && compactTimer) { clearInterval(compactTimer); compactTimer = null; }
}
function compactTick() {
  const c = lastFocused;
  if (!c || !c.win || c.win.isDestroyed() || !c.win.isFocused() || c.win.isMinimized()) { compactEdge = null; return; }
  const p = screen.getCursorScreenPoint(), b = c.win.getContentBounds();
  const x = p.x - b.x, y = p.y - b.y;
  // Showing: hide again once the mouse is well past it (the page doesn't tell the sidebar).
  if (c.overlay === 'peek' || c.overlay === 'peektop') {
    const away = c.overlay === 'peek' ? x > settings.sidebarWidth + 30 || x < -20 || y < -20 || y > b.height + 20
      : y > TITLE_H + (settings.bookmarksBar ? BOOKMARKS_H : 0) + 30 || y < -40 || x < -20 || x > b.width + 20;
    if (away && compactEdge === 'away') { compactEdge = null; useWin(c); setOverlay(null, true); }
    else compactEdge = away ? 'away' : null;
    return;
  }
  if (c.overlay || c.htmlFullscreen || c.glance) { compactEdge = null; return; }
  const edge = y >= 0 && y < b.height && x >= 0 && x <= 2 ? 'peek' : x >= 0 && x < b.width && y >= 0 && y <= 2 ? 'peektop' : null;
  if (edge && edge === compactEdge) { compactEdge = null; useWin(c); setOverlay(edge, true); }   // held there for a moment
  else compactEdge = edge;
}
function toggleCompact() { setSetting('compact', !settings.compact); }

function toggleSidebar() {
  settings.sidebarHidden = !settings.sidebarHidden;
  overlay = null;
  saveSettings(); forEachWin(() => layout()); push();
}

// ---------------------------------------------------------------------------
// Keyboard shortcuts (work whether the page or the sidebar has focus)
// ---------------------------------------------------------------------------

// Page source (the page's right-click menu), in a new tab next to it. (Not Ctrl+U: editors
// on the web use it for underline.)
function viewSource(tab) {
  if (!tab || !/^https?:/i.test(tab.url || '')) return;
  createTab('view-source:' + tab.url, { openerId: tab.id });
}

// New tab (+, Ctrl+T): the command bar, or with "New tabs open your homepage" on, the homepage.
function newTabAction() {
  if (settings.homeNewTab) createTab(NEWTAB);
  else ui.webContents.send('palette', { newTab: true });
}

function handleShortcut(input) {
  if (input.type !== 'keyDown') return false;
  const mod = process.platform === 'darwin' ? input.meta : input.control;
  const k = input.key.length === 1 ? input.key.toLowerCase() : input.key;
  const t = activeTab();
  const wc = t && t.view ? t.view.webContents : null;
  if (cur && cur.glance && !input.alt && !input.shift) {
    if (!mod && k === 'Escape') { closeGlance(); return true; }
    if (mod && k === 'w') { closeGlance(); return true; }
    if (mod && k === 'Enter') { expandGlance(); return true; }
  }

  if (mod && !input.shift && !input.alt) {
    switch (k) {
      case 't': newTabAction(); return true;
      case 'n': newWindow(); return true;
      case 'l': ui.webContents.send('palette', { newTab: false }); return true;
      case 'w': if (t) closeTab(t.id); return true;
      case 'r': if (wc) wc.reload(); return true;
      case 'f': openFind(); return true;
      case 'p': if (wc) wc.print(); return true;
      case 'o': openFileDialog(); return true;
      case 'd': toggleBookmarkActive(); return true;
      case 'h': openHistory(); return true;
      case 'j': ui.webContents.send('panel', 'downloads'); return true;
      case 'Tab': cycle(1); return true;
      case 'PageDown': cycle(1); return true;
      case 'PageUp': cycle(-1); return true;
      case '=': case '+': zoom(1); return true;
      case '-': zoom(-1); return true;
      case '0': zoom(0); return true;
      case 'F5': if (wc) wc.reloadIgnoringCache(); return true;
      case 'm': if (t && t.view) toggleMute(t.id); return true;
    }
    if (/^[1-9]$/.test(k)) {
      const n = Number(k);
      const vis = tabs.filter(inWs);
      const target = n === 9 ? vis[vis.length - 1] : vis[n - 1];
      if (target) activate(target.id);
      return true;
    }
  }
  if (mod && input.shift && !input.alt) {
    switch (k) {
      case 't': reopenClosed(); return true;
      case 'Tab': cycle(-1); return true;
      case 'r': if (wc) wc.reloadIgnoringCache(); return true;
      case 'i': if (wc) wc.toggleDevTools(); return true;
      case 'Delete': ui.webContents.send('panel', 'settings'); return true;
      case 'b': setSetting('bookmarksBar', !settings.bookmarksBar); return true;
      case '+': case '=': zoom(1); return true;
      case 'c': if (t && /^(https?|file):/i.test(t.url)) copyLinkToast(t.url); return true;   // copy this page's link (like Zen)
      case 'w': if (win && !win.isDestroyed()) win.close(); return true;
      case 'q': app.quit(); return true;   // quit Drift (closes every window, even with Stay ready on)
      case 'x': startZap(t); return true;   // hide an element on this site
      case 'PageUp': nudgeTab(-1); return true;
      case 'PageDown': nudgeTab(1); return true;
    }
  }
  if (mod && input.alt && !input.shift && k === 's') { toggleSidebar(); return true; }
  if (mod && input.alt && !input.shift && k === 'c') { toggleCompact(); return true; }
  if (mod && input.alt && !input.shift && k === 't') { createTab(NEWTAB); return true; }   // always the homepage
  if (mod && input.shift && !input.alt && k === 'n') { newPrivateWindow(); return true; }
  if (mod && input.alt && !input.shift && k === 'p') { setSidePanel(!(cur.side && cur.side.open)); return true; }
  if (mod && input.alt && !input.shift && k === 'i') { openAI(); return true; }
  if (mod && input.alt && !input.shift && k === 'r') { openReader(activeTab()); return true; }
  if (mod && input.shift && !input.alt && k.toLowerCase() === 's') { takeScreenshot(activeTab(), false); return true; }
  if (input.alt && !mod && !input.shift) {
    if (k === 'ArrowLeft') { if (wc && wc.navigationHistory.canGoBack()) wc.navigationHistory.goBack(); return true; }
    if (k === 'ArrowRight') { if (wc && wc.navigationHistory.canGoForward()) wc.navigationHistory.goForward(); return true; }
    if (k === 'd') { ui.webContents.send('palette', { newTab: false }); return true; }
    if (k === 'Home') { navigate(NEWTAB); return true; }
  }
  if (!mod && !input.alt) {
    if (k === 'F5') { if (wc) input.shift ? wc.reloadIgnoringCache() : wc.reload(); return true; }
    if (k === 'F6') { ui.webContents.send('palette', { newTab: false }); return true; }
    if (k === 'F11') { win.setFullScreen(!win.isFullScreen()); return true; }
    if (k === 'F12') { if (wc) wc.toggleDevTools(); return true; }
    if (k === 'Escape' && findOpen) { closeFind(); return true; }
    if (k === 'Escape' && (overlay === 'palette' || overlay === 'modal')) { setOverlay(null); return true; }
  }
  return false;
}

// ---------------------------------------------------------------------------
// Context menus
// ---------------------------------------------------------------------------

function pageContextMenu(tab, wc, p) {
  const m = [];
  const sep = () => { if (m.length && m[m.length - 1].type !== 'separator') m.push({ type: 'separator' }); };
  if (p.misspelledWord && p.dictionarySuggestions.length) {
    for (const s of p.dictionarySuggestions.slice(0, 5)) m.push({ label: s, click: () => wc.replaceMisspelling(s) });
    m.push({ label: 'Add to dictionary', click: () => wc.session.addWordToSpellCheckerDictionary(p.misspelledWord) });
    sep();
  }
  if (p.linkURL) {
    m.push({ label: 'Open link in new tab', click: () => createTab(p.linkURL, { activate: false, openerId: tab.id }) });
    if (/^https?:/i.test(p.linkURL)) m.push({ label: 'Glance (Alt+click)', click: () => openGlance(p.linkURL, tab) });
    const priv = isPrivateTab(tab);
    m.push({ label: priv ? 'Open link in new private window' : 'Open link in new window', click: () => priv ? newPrivateWindow([p.linkURL]) : newWindow([p.linkURL]) });
    m.push({ label: 'Open link here', click: () => { tab.url = p.linkURL; loadIn(wc, p.linkURL); } });
    if (!priv) m.push({ label: 'Open link in private window', click: () => newPrivateWindow([p.linkURL]) });
    if (/^https?:/i.test(p.linkURL)) m.push({ label: 'Open link in side panel', click: () => setSidePanel(true, p.linkURL) });
    m.push({ label: 'Save link as…', click: () => { wc.__driftDl = Date.now(); wc.downloadURL(p.linkURL); } });
    if (!tab.pinned && !splitOf(tab.id) && tab.id === activeId) m.push({ label: 'Open link in split view', click: () => { const o = createTab(p.linkURL, { activate: false, openerId: tab.id }); useTab(tab); splitWith(o.id); } });
    m.push({ label: 'Copy link address', click: () => copyLinkToast(p.linkURL) });
    if (p.linkText && p.linkText.trim()) m.push({ label: 'Copy link text', click: () => clipboard.writeText(p.linkText.trim()) });
    sep();
  }
  if (p.mediaType === 'video' || p.mediaType === 'audio') {
    const kind = p.mediaType;
    if (kind === 'video') m.push({ label: 'Picture in picture', click: () => pipAt(wc, p) });
    if (kind === 'video' && /^https?:/i.test(tab.url)) m.push({ label: 'Cast to TV…', click: () => openCast(tab) });
    // Saving: only for a plain file. Most big sites stream video in pieces (a "blob:" source),
    // which can't be saved as one file.
    if (/^https?:/i.test(p.srcURL || '')) {
      m.push({ label: `Save ${kind} as…`, click: () => { wc.__driftDl = Date.now(); wc.downloadURL(p.srcURL); } });
      m.push({ label: `Open ${kind} in new tab`, click: () => createTab(p.srcURL, { activate: false, openerId: tab.id }) });
      m.push({ label: `Copy ${kind} address`, click: () => clipboard.writeText(p.srcURL) });
    } else if (p.srcURL) {
      m.push({ label: `This ${kind} streams in pieces and can't be saved`, enabled: false });
    }
    sep();
  }
  if (p.mediaType === 'image' && p.srcURL) {
    m.push({ label: 'Open image in new tab', click: () => createTab(p.srcURL, { activate: false, openerId: tab.id }) });
    m.push({ label: 'Save image as…', click: () => { wc.__driftDl = Date.now(); wc.downloadURL(p.srcURL); } });
    m.push({ label: 'Copy image', click: () => wc.copyImageAt(p.x, p.y) });
    m.push({ label: 'Copy image address', click: () => clipboard.writeText(p.srcURL) });
    sep();
  }
  if (p.isEditable) {
    m.push({ role: 'undo', enabled: p.editFlags.canUndo }, { role: 'redo', enabled: p.editFlags.canRedo }, { type: 'separator' });
    m.push({ role: 'cut', enabled: p.editFlags.canCut }, { role: 'copy', enabled: p.editFlags.canCopy },
      { role: 'paste', enabled: p.editFlags.canPaste }, { role: 'pasteAndMatchStyle', label: 'Paste as plain text', enabled: p.editFlags.canPaste },
      { role: 'selectAll' });
    sep();
  } else if (p.selectionText && p.selectionText.trim()) {
    const sel = p.selectionText.trim();
    m.push({ role: 'copy' });
    const short = sel.length > 28 ? sel.slice(0, 28) + '…' : sel;
    m.push({ label: `Search ${SEARCH_ENGINES[settings.searchEngine].name} for “${short}”`, click: () => createTab(searchUrl(sel), { openerId: tab.id }) });
    if (!tab.side) m.push({ label: 'Ask AI about this', click: () => { useTab(tab); openAI('ask', sel); } });
    sep();
  }
  if (!p.linkURL && !p.isEditable && !p.selectionText && p.mediaType === 'none') {
    m.push({ label: 'Back', enabled: wc.navigationHistory.canGoBack(), click: () => wc.navigationHistory.goBack() });
    m.push({ label: 'Forward', enabled: wc.navigationHistory.canGoForward(), click: () => wc.navigationHistory.goForward() });
    m.push({ label: 'Reload', click: () => wc.reload() });
    sep();
    m.push({ label: 'Print…', click: () => wc.print() });
    m.push({ label: 'Find on page', click: openFind });
    m.push({ label: 'Copy page link', click: () => copyLinkToast(tab.url) });
    if (/^https?:/i.test(tab.url)) m.push({ label: 'View page source', click: () => viewSource(tab) });
    if (/^https?:/i.test(tab.url) && !tab.side) m.push({ label: 'Summarize this page with AI', click: () => { useTab(tab); openAI('summarize'); } });
    if (/^https?:/i.test(tab.url)) m.push({ label: `Translate page to ${String(settings.translateTo || 'English').slice(0, 30)} (AI)`, click: () => translatePage(tab) });
    if (/^https?:/i.test(tab.url) && p.mediaType !== 'video') m.push({ label: 'Picture in picture', click: () => pipAny(wc, p) });
    if (/^https?:/i.test(tab.url)) m.push({ label: 'Cast to TV…', click: () => openCast(tab) });
    sep();
    if (/^https?:/i.test(tab.url) || tab.url.startsWith('drift://reader/')) m.push({ label: tab.url.startsWith('drift://reader/') ? 'Leave reader view' : 'Reader view', accelerator: 'Ctrl+Alt+R', click: () => openReader(tab) });
    m.push({ label: 'Screenshot', submenu: [
      { label: 'Visible part (copy and save)', accelerator: 'Ctrl+Shift+S', click: () => takeScreenshot(tab, false) },
      { label: 'Whole page (copy and save)', click: () => takeScreenshot(tab, true) },
      { label: 'Open screenshots folder', click: () => { const d = path.join(app.getPath('pictures'), 'Drift Screenshots'); fs.promises.mkdir(d, { recursive: true }).then(() => shell.openPath(d)).catch(() => {}); } },
    ] });
    if (/^https?:/i.test(tab.url)) m.push({ label: 'QR code for this page', click: () => showQr(tab) });
    sep();
  }
  // Hiding ads and other clutter, on every kind of right-click (images, links, frames, blank space).
  if (/^https?:/i.test(tab.url) && !p.isEditable && !tab.side) {
    sep();
    m.push({ label: 'Hide this item', click: () => { useTab(tab); hideAt(tab, { x: p.x, y: p.y }); } });
    m.push({ label: 'Hide distracting items…', click: () => { useTab(tab); startZap(tab, { x: p.x, y: p.y }); } });
    const hid = (settings.zaps[zapHost(tab.url)] || []).length;
    if (hid) m.push({ label: `Show hidden items (${hid})`, click: () => showHidden(tab) });
    sep();
  }
  if (extensions) {
    const extItems = extensions.getContextMenuItems(wc, p);
    if (extItems.length) { sep(); m.push(...extItems); sep(); }
  }
  m.push({ label: 'Inspect', click: () => wc.inspectElement(p.x, p.y) });
  popupMenu(m);
}

// (In this Electron the clipboard calls return promises.)
const readClipboard = async () => { try { return String(await clipboard.readText() || ''); } catch { return ''; } };
async function uiEditMenu(p) {
  if (!p.isEditable && !(p.selectionText || '').trim()) return;
  const m = [];
  if (p.isEditable) {
    const ctx = cur, clip = (await readClipboard()).trim();
    if (!windows.includes(ctx)) return; useWin(ctx);   // (other windows may have run meanwhile)
    m.push({ role: 'undo', enabled: p.editFlags.canUndo }, { role: 'redo', enabled: p.editFlags.canRedo }, { type: 'separator' },
      { role: 'cut', enabled: p.editFlags.canCut }, { role: 'copy', enabled: p.editFlags.canCopy }, { role: 'paste', enabled: p.editFlags.canPaste });
    // In the address bar: paste and open it (or search for it) in one go.
    if (overlay === 'palette' && clip) m.push({ label: /^\S+$/.test(clip) && /[.:/]/.test(clip) ? 'Paste and go' : 'Paste and search', click: () => ui.webContents.send('paste-go', clip.slice(0, 4000)) });
    m.push({ type: 'separator' }, { role: 'selectAll' });
  } else m.push({ role: 'copy' });
  popupMenu(m);
}
// Copy a link and say so.
function copyLinkToast(url) {
  copyLink(url);
  if (ui && !ui.webContents.isDestroyed()) ui.webContents.send('toast', { text: 'Link copied', icon: 'copy', ms: 1800 });
}
// Tabs showing the same page twice (or more): keep the first, close the rest.
function closeDuplicateTabs() {
  const seen = new Set(); let n = 0;
  for (const t of tabs.filter(t => !t.pinned && inWs(t))) {
    const key = (t.url || '').replace(/#.*$/, '');
    if (isInternal(t.url)) continue;
    if (seen.has(key)) { closeTab(t.id); n++; } else seen.add(key);
  }
  if (ui && !ui.webContents.isDestroyed()) ui.webContents.send('toast', { text: n ? `Closed ${n} duplicate tab${n === 1 ? '' : 's'}` : 'No duplicate tabs', icon: 'tab', ms: 2200 });
}
// Ctrl+Shift+PageUp / PageDown: move the tab up or down the list (not past Essentials).
function nudgeTab(dir) {
  const t = activeTab(); if (!t || t.pinned) return;
  const vis = tabs.filter(x => !x.pinned && inWs(x));
  const i = vis.indexOf(t); let other = vis[i + dir]; if (i < 0 || !other) return;
  const same = !!t.folder && other.folder === t.folder;
  // At the edge of its own folder: the first step only takes it out of the folder.
  if (t.folder && !same) {
    const rest = vis.filter(x => x.folder === t.folder && x !== t), without = tabs.filter(x => x !== t);
    const anchor = rest.length ? (dir < 0 ? rest[0] : rest[rest.length - 1]) : null;
    moveTab(t.id, anchor ? without.indexOf(anchor) + (dir > 0 ? 1 : 0) : tabs.indexOf(t), false, null);
    return;
  }
  // Another folder is passed over as a whole (to its first tab going up, its last going down).
  if (other.folder && !same) { const fs_ = vis.filter(x => x.folder === other.folder); other = dir < 0 ? fs_[0] : fs_[fs_.length - 1]; }
  const without = tabs.filter(x => x !== t);
  moveTab(t.id, without.indexOf(other) + (dir > 0 ? 1 : 0), false, same ? t.folder : null);
}
function tabContextMenu(id) {
  const tab = tabs.find(t => t.id === id); if (!tab) return;
  const wsItems = wsOn() && !tab.pinned && settings.wsList.length > 1 ? [{ label: 'Move to workspace', submenu: settings.wsList.map(w => ({
    label: `${w.icon ? w.icon + '  ' : ''}${w.name}`, type: 'radio', checked: (tab.ws || settings.wsList[0].id) === w.id, click: () => moveTabToWs(tab, w.id) })) }] : [];
  const wc = tab.view ? tab.view.webContents : null;
  popupMenu([
    { label: 'Reload', enabled: !!wc, click: () => wc && wc.reload() },
    { label: 'Duplicate', click: () => createTab(tab.url, { openerId: tab.id, hist: tabHist(tab, 25) }) },
    { label: tab.pinned ? 'Remove from Essentials' : 'Add to Essentials', click: () => togglePin(id) },
    ...(tab.pinned && tab.home && tab.url !== tab.home && /^(https?|file):/i.test(tab.url) ? [{ label: 'Make this page its site', click: () => {
      const e = essOf(tab); if (!e) return;
      e.url = tab.url; e.title = tab.title || hostOf(tab.url); e.favicon = (tab.favicon || '').length < 12000 ? tab.favicon || '' : '';
      essentialsChanged();
    } }] : []),
    { label: tab.muted ? 'Unmute tab' : 'Mute tab', enabled: !!wc, click: () => toggleMute(id) },
    { label: `Volume (${Math.round(tab.volume * 100)}%)`, enabled: !!wc, submenu: [300, 200, 150, 100, 75, 50, 25, 10].map(p => ({
      label: p + '%', type: 'radio', checked: Math.round(tab.volume * 100) === p, click: () => setTabVolume(id, p / 100),
    })) },
    { label: 'Copy link', click: () => copyLinkToast(tab.url) },
    { label: 'Picture in picture', enabled: !!wc && /^https?:/i.test(tab.url), click: () => pipAny(wc) },
    { label: 'Cast to TV…', enabled: !!wc && /^https?:/i.test(tab.url), click: () => openCast(tab) },
    { type: 'separator' },
    ...(splitOf(id) ? [{ label: 'Close split view', click: () => unsplit(id) }]
      : tab.pinned ? [] : [
        ...(id !== activeId && !(activeTab() || {}).pinned ? [{ label: 'Split view with current tab', click: () => splitWith(id) }] : []),
        { label: 'Split view with…', submenu: (() => {
            const others = tabs.filter(o => o.id !== id && !o.pinned && inWs(o)).sort((a, b) => b.lastActive - a.lastActive).slice(0, 15);
            const items = others.map(o => ({ label: (o.title || hostOf(o.url) || 'New Tab').slice(0, 60), click: () => { if (id !== activeId) activate(id); splitWith(o.id); } }));
            return [...(items.length ? items : [{ label: 'No other tabs', enabled: false }]), { type: 'separator' },
              { label: 'New tab', click: () => { if (id !== activeId) activate(id); splitWith('new'); } }];
          })() },
      ]),
    ...(tab.pinned ? [] : gridOf(id) ? [{ label: 'Remove from multiviewer', click: () => removeFromGrid(id) }]
      : [{ label: cur.grid && gridOf(activeId) ? `Add to multiviewer (${cur.grid.ids.length}/4)` : 'Open in multiviewer with current tab',
          enabled: id !== activeId && !(activeTab() || {}).pinned && !(cur.grid && gridOf(activeId) && cur.grid.ids.length >= 4), click: () => addToGrid(id) }]),
    ...(!tab.pinned ? [tab.folder ? { label: 'Remove from folder', click: () => removeFromFolder(tab) }
      : (cur.folders || []).length ? { label: 'Add to folder', submenu: [
          { label: 'New folder', click: () => { const f = newFolder([id]); if (f && ui) ui.webContents.send('folder-edit', f.id, true); } },
          { type: 'separator' },
          ...cur.folders.map(f => ({ label: f.name, click: () => addToFolder(tab, f.id) }))] }
      : { label: 'Add to new folder', click: () => { const f = newFolder([id]); if (f && ui) ui.webContents.send('folder-edit', f.id, true); } }] : []),
    { type: 'separator' },
    ...wsItems,
    tabs.length > 1 ? { label: 'Move to new window', click: () => tabToNewWindow(tab) }
      : { label: 'Open in new window', enabled: !isInternal(tab.url), click: () => cur.private ? newPrivateWindow([tab.url]) : newWindow([tab.url]) },
    ...(!cur.private && !isInternal(tab.url) ? [{ label: 'Open in private window', click: () => newPrivateWindow([tab.url]) }] : []),
    ...(/^https?:/i.test(tab.url) ? [{ label: 'Open in side panel', click: () => setSidePanel(true, tab.url) }] : []),
    ...(windows.filter(c => c !== cur && !!c.private === !!cur.private).length ? [{ label: 'Move to window', submenu: windows.filter(c => c !== cur && !!c.private === !!cur.private).map((c, n) => {
      const t = c.tabs.find(x => x.id === c.activeId) || c.tabs[0];
      return { label: `${(t && (t.title || hostOf(t.url))) || 'Window'} (${c.tabs.length} tab${c.tabs.length === 1 ? '' : 's'})`.slice(0, 60), click: () => moveTabToWindow(tab, c) };
    }) }] : []),
    { type: 'separator' },
    tab.pinned ? { label: 'Unload', enabled: !!tab.view, click: () => closeTab(id) } : { label: 'Close tab', click: () => closeTab(id) },
    // (Only tabs in this workspace: the others aren't on screen.)
    { label: 'Close other tabs', click: () => tabs.filter(t => t.id !== id && !t.pinned && inWs(t)).forEach(t => closeTab(t.id)) },
    { label: 'Close tabs below', click: () => { const i = tabs.indexOf(tab); tabs.slice(i + 1).filter(t => !t.pinned && inWs(t)).forEach(t => closeTab(t.id)); } },
    { label: 'Close duplicate tabs', click: () => closeDuplicateTabs() },
  ]);
}

// ---------------------------------------------------------------------------
// Per-tab volume (Chromium has no per-tab volume API, so we scale audio inside
// the page: see audio-hook.js). 0 = silent, 1 = normal, up to 3 = 300% boost.
// ---------------------------------------------------------------------------

// Once a tab's volume is changed, the hook also runs at the very start of every page load in
// that tab (before the page's own audio code), so it reaches all of the page's sound. Only on
// such tabs: other sites never see it.
function earlyAudio(tab) {
  const wc = tab.view && tab.view.webContents;
  if (!wc || wc.isDestroyed()) return;
  const dbg = wc.debugger;
  const want = tab.volume === 1 ? null : tab.volume;
  if (wc.__driftAudioVol === want) return;
  const old = wc.__driftAudioScript;
  wc.__driftAudioScript = null; wc.__driftAudioVol = want;
  if (old && dbg.isAttached()) dbg.sendCommand('Page.removeScriptToEvaluateOnNewDocument', { identifier: old }).catch(() => {});
  if (want === null) return;
  try { if (!dbg.isAttached()) dbg.attach('1.3'); } catch { return; }
  if (!wc.__driftAudioDetach) {
    wc.__driftAudioDetach = true;
    dbg.on('detach', () => { wc.__driftAudioScript = null; wc.__driftAudioVol = undefined; });   // DevTools or a crash: added again on the next change or load
  }
  dbg.sendCommand('Page.addScriptToEvaluateOnNewDocument', { source: `${AUDIO_HOOK};window.__driftAudio.set(${want});` })
    .then((r) => { if (wc.__driftAudioVol === want) wc.__driftAudioScript = r.identifier; else dbg.sendCommand('Page.removeScriptToEvaluateOnNewDocument', { identifier: r.identifier }).catch(() => {}); })
    .catch(() => { wc.__driftAudioVol = undefined; });
}
// Players a page made that the hook can't see (made with new Audio() and never put on the page,
// inside a web component's shadow DOM, or in an embedded player from another site): found by
// asking the page's JavaScript engine for every audio/video object it holds (DevTools protocol,
// on this tab only), then handed to the hook. Also counts Web Audio the hook can't reach.
// Embedded players from other sites run in their own processes: reached through their own
// DevTools sessions (attached for this tab once its volume is changed).
function volSessions(wc) {
  const dbg = wc.debugger;
  try { if (!dbg.isAttached()) dbg.attach('1.3'); } catch { return [undefined]; }
  if (!wc.__driftFrameSessions) {
    const set = wc.__driftFrameSessions = new Set();
    dbg.on('message', (_e, method, params) => {
      if (method === 'Target.attachedToTarget' && params.targetInfo && params.targetInfo.type === 'iframe') {
        set.add(params.sessionId);
        // Later loads in that embed get the hook from their start too.
        if (wc.__driftAudioVol != null) dbg.sendCommand('Page.addScriptToEvaluateOnNewDocument', { source: `${AUDIO_HOOK};window.__driftAudio.set(${wc.__driftAudioVol});` }, params.sessionId).catch(() => {});
      } else if (method === 'Target.detachedFromTarget') set.delete(params.sessionId);
    });
    dbg.on('detach', () => { set.clear(); wc.__driftFrameSessions = null; });
    dbg.sendCommand('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: false, flatten: true, filter: [{ type: 'iframe' }] }).catch(() => {});
  }
  return [undefined, ...wc.__driftFrameSessions];
}
async function reachHiddenAudio(wc, heavy = true) {
  const dbg = wc.debugger, out = { media: 0, playing: 0, lostContexts: 0, masters: 0, searched: 0 };
  volSessions(wc);
  await new Promise(r => setTimeout(r, 150));   // embeds attached just now report in
  for (const sid of [undefined, ...(wc.__driftFrameSessions || [])]) {
    const send = (m, p) => dbg.sendCommand(m, p, sid);
    let playing = 0;
    try {
      // 1. What the hook already reaches (free).
      const rep = await send('Runtime.evaluate', { expression: 'globalThis.__driftAudio && globalThis.__driftAudio.report ? globalThis.__driftAudio.report() : null', returnByValue: true }).catch(() => null);
      const rv = rep && rep.result && rep.result.value;
      if (rv) { playing += rv.media; out.masters += rv.masters; }
      // 2. Players inside web components (shadow DOM): through the page's structure (cheap).
      try {
        await send('DOM.getDocument', { depth: 0 });
        const q = await send('DOM.performSearch', { query: 'audio, video', includeUserAgentShadowDOM: false });
        if (q.resultCount) {
          const { nodeIds } = await send('DOM.getSearchResults', { searchId: q.searchId, fromIndex: 0, toIndex: Math.min(q.resultCount, 50) });
          for (const nodeId of nodeIds) {
            const o = await send('DOM.resolveNode', { nodeId, objectGroup: 'drift-vol' }).catch(() => null);
            if (o && o.object && o.object.objectId) await send('Runtime.callFunctionOn', { objectId: o.object.objectId, functionDeclaration: 'function () { const s = globalThis.__driftAudio; if (s && s.adopt && this instanceof HTMLMediaElement) { s.adopt(this); return !this.paused; } return false; }', returnByValue: true })
              .then(r => { if (r.result && r.result.value) { playing++; out.media++; } }).catch(() => {});
          }
        }
        if (q.searchId) send('DOM.discardSearchResults', { searchId: q.searchId }).catch(() => {});
      } catch {}
      // 3. Only if nothing playing was found yet: search the page's memory for players it keeps
      //    out of the page. (This makes the page's engine tidy its memory first, which can
      //    pause a heavy page briefly, so it's the last resort, once per page.)
      if (!playing && heavy) {
        out.searched++;
        const proto = await send('Runtime.evaluate', { expression: 'HTMLMediaElement.prototype', objectGroup: 'drift-vol' });
        if (proto.result && proto.result.objectId) {
          const all = await send('Runtime.queryObjects', { prototypeObjectId: proto.result.objectId, objectGroup: 'drift-vol' });
          const r = await send('Runtime.callFunctionOn', { objectId: all.objects.objectId, returnByValue: true, functionDeclaration:
            // (the list also holds the prototypes, e.g. HTMLAudioElement.prototype: skipped)
            'function () { const s = globalThis.__driftAudio; let n = 0, p = 0; for (const el of this) { try { if (Object.prototype.hasOwnProperty.call(el, "constructor")) continue; n++; if (!el.paused) p++; if (s && s.adopt) s.adopt(el); } catch (e) {} } return [n, p]; }' });
          const [n, p] = (r.result && r.result.value) || [0, 0];
          out.media += n; playing += p;
        }
      }
      // 4. Still nothing: is there Web Audio here the hook can't reach (to offer a reload)?
      if (!playing && heavy) {
        const cproto = await send('Runtime.evaluate', { expression: 'typeof BaseAudioContext === "function" ? BaseAudioContext.prototype : null', objectGroup: 'drift-vol' });
        if (cproto.result && cproto.result.objectId) {
          const all = await send('Runtime.queryObjects', { prototypeObjectId: cproto.result.objectId, objectGroup: 'drift-vol' });
          const r = await send('Runtime.callFunctionOn', { objectId: all.objects.objectId, returnByValue: true, functionDeclaration:
            'function () { let lost = 0, ok = 0; for (const c of this) { try { if (Object.prototype.hasOwnProperty.call(c, "constructor") || c.state !== "running") continue; if (c.__driftMaster) ok++; else lost++; } catch (e) {} } return [lost, ok]; }' });
          const [lost, ok] = (r.result && r.result.value) || [0, 0];
          out.lostContexts += lost; out.masters += ok;
        }
      }
    } catch (e) { console.error('[volume] reach', sid || 'page', e.message); }
    out.playing += playing;
    send('Runtime.releaseObjectGroup', { objectGroup: 'drift-vol' }).catch(() => {});
  }
  return out;
}
// After a change on a tab that's playing: hand any hidden players to the hook; if the page's sound
// still can't be reached (Web Audio it set up before the change), offer to reload the tab.
function checkVolumeReach(tab) {
  clearTimeout(tab.__volCheck);
  tab.__volCheck = setTimeout(async () => {
    if (!tab.view || tab.volume === 1) return;
    const wc = tab.view.webContents; if (wc.isDestroyed()) return;
    if (!tab.audible) return;   // nothing playing: the hook takes players as they start (checked again then)
    // Cheap checks first. Most players look at their own position every moment (for a
    // progress bar), which hands them to the hook by itself: give that a moment before the
    // memory search, which can pause a heavy page briefly.
    let found = await reachHiddenAudio(wc, false);
    if (!found.playing) {
      await new Promise(r => setTimeout(r, 700));
      if (!tab.view || wc.isDestroyed() || tab.volume === 1) return;
      found = await reachHiddenAudio(wc, false);
      if (!found.playing) found = await reachHiddenAudio(wc, true);
    }
    tab.__volReach = found;
    // Searched: no need again until the page changes (a heavy page can stutter for a moment
    // while its memory is searched, so it happens once per page, not on every change).
    if (found.media || found.masters || found.lostContexts) tab.__volReached = true;
    if (!tab.audible || tab.muted || tab.__volReloadOffered) return;
    // Playing players now follow the slider; Web Audio already routed through Drift does too.
    if (found.playing || (found.masters && !found.lostContexts)) return;
    if (!found.lostContexts && found.media) return;
    tab.__volReloadOffered = true;
    const c = ctxOfTab(tab);
    if (c && c.ui && !c.ui.webContents.isDestroyed()) c.ui.webContents.send('toast', { text: `This page started its sound before you changed the volume. Reload it to apply ${Math.round(tab.volume * 100)}%`, icon: 'sound', ms: 9000, action: { reloadTab: tab.id } });
  }, 600);
}

// Frames that already have the hook just get the new level (a tiny script); the hook itself is
// sent only to frames that don't have it yet.
function applyVolume(tab, { early = true } = {}) {
  if (!tab.view) return;
  const wc = tab.view.webContents;
  if (wc.isDestroyed()) return;
  if (early) earlyAudio(tab);
  const v = tab.volume;
  const quick = `window.__driftAudio ? (window.__driftAudio.set(${v}), true) : false`;
  const full = `${AUDIO_HOOK};window.__driftAudio.set(${v});`;
  let frames = [];
  try { frames = wc.mainFrame.framesInSubtree; } catch {}
  for (const f of frames) {
    try {
      if (f.isDestroyed()) continue;
      f.executeJavaScript(quick).then((had) => { if (!had && !f.isDestroyed() && tab.volume === v) f.executeJavaScript(full).catch(() => {}); }).catch(() => {});
    } catch {}
  }
}

function setTabVolume(id, v) {
  const tab = findTab(Number(id)); if (!tab) return;
  tab.volume = Math.round(Math.max(0, Math.min(3, Number(v) || 0)) * 100) / 100;
  tab.hadAudio = true;
  if (tab.muted && tab.volume > 0 && tab.view) { tab.muted = false; tab.view.webContents.setAudioMuted(false); }
  // While the slider moves only the level changes; the slower parts wait until it settles:
  // registering the hook for future loads, the one-time search for hidden players, and
  // updating the sidebar.
  applyVolume(tab, { early: false });
  clearTimeout(tab.__volSettle);
  tab.__volSettle = setTimeout(() => {
    if (!tab.view || tab.view.webContents.isDestroyed()) return;
    earlyAudio(tab);
    if (!tab.__volReached) checkVolumeReach(tab);
    const c = ctxOfTab(tab); if (c) push(c);
  }, 350);
}
// A clip that starts on a page not yet searched since it loaded: search it (once). Pages that
// were searched already catch new players themselves (the hook watches play()).
function recheckVolume(tab) { if (tab.volume !== 1 && tab.view && !tab.__volReached) checkVolumeReach(tab); }

function toggleMute(id) {
  const tab = tabs.find(t => t.id === id); if (!tab || !tab.view) return;
  tab.muted = !tab.muted;
  tab.view.webContents.setAudioMuted(tab.muted || !!tab.gridQuiet);
  push();
}

// ---------------------------------------------------------------------------
// History & suggestions
// ---------------------------------------------------------------------------

// Searches you make, on any of these sites (address bar searches included): recognised from the
// results page's address, so searches on Google, YouTube, Amazon and the rest all count.
const SEARCH_SITES = [
  [/(^|\.)google\.[a-z.]+$/, /^\/search$/, 'q', 'Google'],
  [/(^|\.)bing\.com$/, /^\/search$/, 'q', 'Bing'],
  [/(^|\.)duckduckgo\.com$/, /^\/$/, 'q', 'DuckDuckGo'],
  [/^search\.brave\.com$/, /^\/search$/, 'q', 'Brave Search'],
  [/(^|\.)startpage\.com$/, /^\/(do\/|sp\/)?search$/, 'q', 'Startpage'],
  [/(^|\.)search\.yahoo\.com$/, /^\/search/, 'p', 'Yahoo'],
  [/(^|\.)ecosia\.org$/, /^\/search$/, 'q', 'Ecosia'],
  [/(^|\.)youtube\.com$/, /^\/results$/, 'search_query', 'YouTube'],
  [/(^|\.)amazon\.[a-z.]+$/, /^\/s$/, 'k', 'Amazon'],
  [/(^|\.)reddit\.com$/, /^\/search\/?$/, 'q', 'Reddit'],
  [/(^|\.)twitch\.tv$/, /^\/search$/, 'term', 'Twitch'],
  [/^(x|twitter)\.com$/, /^\/search$/, 'q', 'X'],
  [/(^|\.)wikipedia\.org$/, /^\/w\/index\.php$/, 'search', 'Wikipedia'],
  [/(^|\.)github\.com$/, /^\/search$/, 'q', 'GitHub'],
  [/(^|\.)ebay\.com$/, /^\/sch\//, '_nkw', 'eBay'],
  [/(^|\.)tiktok\.com$/, /^\/search/, 'q', 'TikTok'],
  [/(^|\.)perplexity\.ai$/, /^\/search/, 'q', 'Perplexity'],
];
function parseSearch(url) {
  let u; try { u = new URL(url); } catch { return null; }
  const host = u.hostname.toLowerCase().replace(/^www\./, '');
  for (const [h, p, key, engine] of SEARCH_SITES) {
    if (!h.test(host) || !p.test(u.pathname)) continue;
    const q = (u.searchParams.get(key) || '').trim();
    return q ? { q: q.slice(0, 300), engine } : null;
  }
  return null;
}
function addSearch(url) {
  const s0 = parseSearch(url); if (!s0) return;
  const last = searches[0];
  // The same search again within a few minutes (paging through results, coming back): once.
  if (last && last.q.toLowerCase() === s0.q.toLowerCase() && last.engine === s0.engine && Date.now() - last.t < 10 * 60e3) { last.t = Date.now(); last.url = url; }
  else searches.unshift({ q: s0.q, engine: s0.engine, url, t: Date.now() });
  if (searches.length > 5000) searches.length = 5000;
  saveSearches();
}

// History search by words on the page (pagetext.js): a few seconds after a page (or a site's
// own in-page navigation, like the next YouTube video) has loaded, its text is asked for once.
// Nothing from private windows, mail or banking sites, or pages that aren't in your history.
function grabPageWords(tab, wc, url) {
  clearTimeout(tab.wordsTimer);
  if (!settings.pageWords || !pageText || !/^https?:/i.test(url) || isPrivateTab(tab) || tab.glance || pageTextSkip(hostOf(url))) return;
  tab.wordsTimer = setTimeout(() => {
    if (!tab.view || tab.view.webContents !== wc || wc.isDestroyed() || tab.url !== url || !history.has(url) || isPrivateTab(tab)) return;
    try { wc.send('drift-pagetext-grab', url); } catch {}
  }, 3500);
}

// History page: switch to it if it's open in this window, else open it (fresh) in a new tab.
function openHistory() {
  const open = tabs.find(t => inWs(t) && (t.url || '').startsWith('drift://history'));
  if (open) { activate(open.id); if (open.view) open.view.webContents.reload(); return; }
  createTab('drift://history/');
}

function addHistory(url, title) {
  if (isInternal(url) || !/^https?:/.test(url)) return;
  if (cur && cur.private) return;   // private windows keep no history or searches
  addSearch(url);
  const h = history.get(url) || { url, title: '', visits: 0, last: 0 };
  h.visits++; h.last = Date.now(); if (title) h.title = title;
  history.set(url, h); histVer++;
  saveHistory();
}

// What suggestions compare, worked out once per history entry (again only if its title changes)
// instead of on every keystroke.
const hCache = new WeakMap();
function hInfo(h) {
  let c = hCache.get(h);
  if (!c || c.t !== h.title) {
    const http = /^https?:/i.test(h.url);
    c = { t: h.title, u: h.url.toLowerCase(), ti: (h.title || '').toLowerCase(), host: hostOf(h.url), http,
      bare: h.url.replace(/^https?:\/\/(www\.)?/i, '').replace(/\/$/, '') };
    c.bareL = c.bare.toLowerCase();
    hCache.set(h, c);
  }
  return c;
}
function frecency(h) {
  const ageDays = (Date.now() - h.last) / 864e5;
  return h.visits * (ageDays < 1 ? 100 : ageDays < 7 ? 70 : ageDays < 30 ? 50 : 30);
}

async function suggest(q) {
  q = (q || '').trim().toLowerCase();
  const out = [];
  if (!q) {
    return { items: [...history.values()].sort((a, b) => frecency(b) - frecency(a)).slice(0, 6)
      .map(h => ({ kind: 'history', url: h.url, title: h.title || hostOf(h.url) })) };
  }
  const priv = !!(cur && cur.private);
  for (const t of allTabs()) {
    if (isPrivateTab(t) !== priv) continue;   // private and normal windows don't see each other's tabs
    if (t.id !== activeId && ((t.title || '').toLowerCase().includes(q) || t.url.toLowerCase().includes(q)))
      out.push({ kind: 'tab', id: t.id, url: t.url, title: t.title || t.url, favicon: t.favicon });
  }
  if (bookmarks) {
    const seenB = new Set();
    for (const b of bookmarks.all()) {
      if (seenB.size >= 4) break;
      if ((b.title || '').toLowerCase().includes(q) || b.url.toLowerCase().includes(q)) { seenB.add(b.url); out.push({ kind: 'bookmark', url: b.url, title: b.title || hostOf(b.url) }); }
    }
  }
  const hits = [];
  for (const h of history.values()) {
    const c = hInfo(h);
    if (c.u.includes(q) || c.ti.includes(q)) {
      const bonus = c.host.startsWith(q) ? 1000 : 0;
      hits.push([frecency(h) + bonus, h]);
    }
  }
  hits.sort((a, b) => b[0] - a[0]);
  for (const [, h] of hits.slice(0, 6)) if (!out.some(o => o.url === h.url)) out.push({ kind: 'history', url: h.url, title: h.title || hostOf(h.url) });
  return { items: out.slice(0, 10), searches: [], inline: inlineCompletion(q) };
}
// Search suggestions from the web, asked separately so your own tabs, bookmarks and history
// show at once instead of waiting on the network.
const remoteSugg = new Map();   // query -> suggestions (recent ones; typing back and forth)
async function suggestRemote(q) {
  q = (q || '').trim().toLowerCase();
  if (!settings.suggestions || q.length < 2) return [];
  if (remoteSugg.has(q)) return remoteSugg.get(q);
  try {
    const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 1500);
    const r = await net.fetch('https://duckduckgo.com/ac/?type=list&q=' + encodeURIComponent(q), { signal: ctl.signal });
    const j = await r.json(); clearTimeout(t);
    const list = (j[1] || []).filter(s => typeof s === 'string' && s.toLowerCase() !== q).slice(0, 4);
    remoteSugg.set(q, list); if (remoteSugg.size > 200) remoteSugg.delete(remoteSugg.keys().next().value);
    return list;
  } catch { return []; }
}

// Address-bar autocomplete: the most-visited site (or address) that starts with what's typed,
// e.g. "tw" -> "twitch.tv". Only whole hosts, or full addresses once a "/" is typed.
function inlineCompletion(q) {
  if (!q || /\s/.test(q) || /^[a-z]+:/.test(q)) return '';
  const bare = (u) => u.replace(/^https?:\/\/(www\.)?/i, '').replace(/\/$/, '');
  const pathMode = q.includes('/');
  const scores = new Map();
  for (const h of history.values()) {
    const c = hInfo(h);
    if (!c.http) continue;
    const cand = pathMode ? c.bare : c.host;
    if (!cand || !(pathMode ? c.bareL : cand).startsWith(q) || cand.length <= q.length) continue;
    scores.set(cand, (scores.get(cand) || 0) + frecency(h));
  }
  if (bookmarks) for (const b of bookmarks.all()) {
    if (!/^https?:/i.test(b.url || '')) continue;
    const cand = pathMode ? bare(b.url) : hostOf(b.url);
    if (cand && cand.toLowerCase().startsWith(q) && cand.length > q.length) scores.set(cand, (scores.get(cand) || 0) + 50);
  }
  let best = '', bestScore = -1;
  for (const [cand, sc] of scores) if (sc > bestScore || (sc === bestScore && cand.length < best.length)) { best = cand; bestScore = sc; }
  return best;
}

// Worked out again only after history or the hidden list changes (not on every new tab).
let histVer = 0, topCache = null;
function topSites() {
  const key = histVer + '|' + settings.hiddenSites.join() + '|' + Object.keys(faviconStore).length;
  if (topCache && topCache.key === key) return topCache.list;
  const m = new Map();
  for (const h of history.values()) {
    let u; try { u = new URL(h.url); } catch { continue; }
    const host = u.hostname.replace(/^www\./, ''); if (!host) continue;
    let e = m.get(host);
    if (!e) { e = { host, url: u.origin, title: '', score: 0 }; m.set(host, e); }
    e.score += frecency(h); if (!e.title && h.title) e.title = h.title;
  }
  const hidden = new Set(settings.hiddenSites);
  const list = [...m.values()].filter(e => !hidden.has(e.host)).sort((a, b) => b.score - a.score).slice(0, 8)
    .map(e => ({ ...e, icon: faviconStore[e.host] || faviconStore[e.host.replace(/^www\./, '')] || '' }));
  topCache = { key, list };
  return list;
}

// ---------------------------------------------------------------------------
// Shields (ad & tracker blocking via Ghostery's engine — same lists as uBlock)
// ---------------------------------------------------------------------------

// priv: a private window's page (always the built-in blocker, with its per-site switch).
function shieldsOnFor(url, priv) {
  if (!settings.shields) return false;
  if (settings.shieldsEngine === 'ubo' && !priv) return true;
  const h = hostOf(url);
  return !h || !settings.shieldsAllow.includes(h);
}

// Where the bundled uBlock Origin lives (outside the app archive so Chromium can load it).
function uboPath() {
  return app.isPackaged ? path.join(process.resourcesPath, 'extensions', 'ublock') : path.join(__dirname, '..', 'extensions', 'ublock');
}
// The installed app carries uBlock Origin as one packed file (scripts/pack-ubo.js), so
// installing and updating writes one file instead of ~640. It's unpacked into Drift's data
// folder the first time, and again only when its contents changed (by hash).
async function ensureUboDir() {
  const pack = path.join(process.resourcesPath || '', 'extensions', 'ublock.pack');
  if (!app.isPackaged || !fs.existsSync(pack)) return uboPath();   // development, or an older layout
  const fh = await fs.promises.open(pack, 'r');
  try {
    const lenBuf = Buffer.alloc(4); await fh.read(lenBuf, 0, 4, 0);
    const hlen = lenBuf.readUInt32LE(0);
    const hBuf = Buffer.alloc(hlen); await fh.read(hBuf, 0, hlen, 4);
    const header = JSON.parse(hBuf.toString('utf8'));
    const root = file('ublock'), dir = path.join(root, header.hash);
    if (fs.existsSync(path.join(dir, '.complete'))) return dir;
    // Unpack into a temporary folder, then move it into place, so an interrupted unpack
    // never leaves a half-written extension behind.
    const tmp = dir + '.tmp';
    await fs.promises.rm(tmp, { recursive: true, force: true });
    let pos = 4 + hlen;
    const made = new Set();
    for (const [rel, size] of header.files) {
      if (rel.includes('..')) { pos += size; continue; }
      const out = path.join(tmp, ...rel.split('/'));
      const d = path.dirname(out);
      if (!made.has(d)) { await fs.promises.mkdir(d, { recursive: true }); made.add(d); }
      const buf = Buffer.alloc(size); if (size) await fh.read(buf, 0, size, pos);
      await fs.promises.writeFile(out, buf);
      pos += size;
    }
    await fs.promises.writeFile(path.join(tmp, '.complete'), header.hash);
    await fs.promises.rm(dir, { recursive: true, force: true });
    await fs.promises.rename(tmp, dir);
    // Older unpacked versions are no longer used.
    for (const old of await fs.promises.readdir(root)) if (old !== header.hash) fs.promises.rm(path.join(root, old), { recursive: true, force: true }).catch(() => {});
    console.log('[shields] unpacked uBlock Origin', header.hash);
    return dir;
  } finally { await fh.close(); }
}

// Chromium's User-Agent client hints, which Electron leaves off page loads, are added by a
// small helper (extensions/drift-hints/bg.js). It normally runs inside uBlock Origin's
// background page (scripts/sync-hints.js copies it there), so it costs no extra process; the
// standalone extension is loaded only when uBlock Origin is off. Either way it runs as an
// extension, alongside uBO's network filtering instead of replacing it.
function hintsPath() {
  return app.isPackaged ? path.join(process.resourcesPath, 'extensions', 'drift-hints') : path.join(__dirname, '..', 'extensions', 'drift-hints');
}
let hintsId = null;
async function loadHintsExt() {
  if (hintsId) return;
  try { const ext = await extApi().loadExtension(hintsPath(), { allowFileAccess: false }); hintsId = ext.id; await bgReady(ext.id); }
  catch (e) { console.error('[hints] could not load:', e.message); }
}
function unloadHintsExt() {
  if (!hintsId) return;
  try { extApi().removeExtension(hintsId); } catch {}
  hintsId = null;
}
// Resolves once an extension's background page has loaded (or after `ms`). It waits on the
// page's own load event (checking every 25 ms held the first page back by up to 25 ms).
async function bgReady(id, ms = 1500) {
  const prefix = `chrome-extension://${id}/`, end = Date.now() + ms;
  const find = () => webContents.getAllWebContents().find(w => w.getType() === 'backgroundPage' && w.getURL().startsWith(prefix));
  let bg = find();
  while (!bg && Date.now() < end) { await new Promise(r => setTimeout(r, 5)); bg = find(); }
  if (!bg || bg.isDestroyed() || !bg.isLoading()) return;
  await new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      if (!bg.isDestroyed()) { bg.removeListener('did-finish-load', done); bg.removeListener('did-fail-load', failed); }
      bg.removeListener('destroyed', done);
      resolve();
    };
    const failed = (_e, _code, _desc, _url, isMain) => { if (isMain) done(); };
    const timer = setTimeout(done, Math.max(0, end - Date.now()));
    bg.on('did-finish-load', done); bg.on('did-fail-load', failed); bg.on('destroyed', done);
  });
}

// Report the claimed Chrome version through Chromium's own user-agent override (the one
// DevTools device emulation uses), so navigator.userAgent, navigator.userAgentData and the
// request headers all agree natively, without patching anything in the page.
let startupGate = Promise.resolve();   // first page loads wait for this (see app startup)
let uaMeta = null;       // override for normal sites (null when the engine is reported as-is)
let hintSets = null;     // header values for the built-in blocker path: { low, high, realLow, realHigh }
function applyIdentity(wc) {
  if (!uaMeta || !wc || wc.isDestroyed() || wc.__driftSignin) return;
  const type = wc.getType();
  if (type !== 'window' && type !== 'browserView' && type !== 'webview') return;
  const dbg = wc.debugger;
  try { if (!dbg.isAttached()) dbg.attach('1.3'); } catch { return; }
  if (!wc.__driftIdentity) {
    wc.__driftIdentity = true;
    // DevTools or a crash can drop the session; put it back.
    if (!wc.__driftDetachHook) {   // once per page: sign-in round trips reset __driftIdentity
      wc.__driftDetachHook = true;
      dbg.on('detach', () => { wc.__driftIdentity = false; if (!wc.__driftSignin && !wc.isDestroyed()) setTimeout(() => applyIdentity(wc), 500); });
    }
  }
  dbg.sendCommand('Emulation.setUserAgentOverride', { userAgent: chromeUA(), userAgentMetadata: uaMeta }).catch(() => {});
}
// Reads the engine's real platform details once, from Drift's own UI page.
// Any window's sidebar UI (for small jobs like reading the engine's details or drawing an icon).
function anyUi() { saveCtx(); const c = (cur && cur.ui && !cur.ui.webContents.isDestroyed()) ? cur : windows.find(w => w.ui && !w.ui.webContents.isDestroyed()); return c ? c.ui : null; }
async function initIdentity() {
  const ui = anyUi(); if (!ui) return;
  const real = await ui.webContents.executeJavaScript(`(async () => {
    const d = navigator.userAgentData;
    const h = await d.getHighEntropyValues(['architecture','bitness','fullVersionList','model','platformVersion','wow64']);
    return { ...h, brands: d.brands, platform: d.platform, mobile: d.mobile };
  })()`).catch(() => null);
  if (!real) return;
  const fmt = (l) => l.map(b => `"${b.brand}";v="${b.version}"`).join(', ');
  const q = (v) => `"${v || ''}"`;
  const sets = (brands, full) => [
    { 'sec-ch-ua': fmt(brands), 'sec-ch-ua-mobile': real.mobile ? '?1' : '?0', 'sec-ch-ua-platform': q(real.platform) },
    { 'sec-ch-ua-arch': q(real.architecture), 'sec-ch-ua-bitness': q(real.bitness), 'sec-ch-ua-full-version-list': fmt(full),
      'sec-ch-ua-model': q(real.model), 'sec-ch-ua-platform-version': q(real.platformVersion), 'sec-ch-ua-wow64': real.wow64 ? '?1' : '?0' },
  ];
  let brands = real.brands, full = real.fullVersionList || [];
  if (CLAIM) {
    brands = [{ brand: CLAIM.greaseBrand, version: CLAIM.greaseVersion }, { brand: 'Chromium', version: String(CLAIM.chromeMajor) }];
    full = [{ brand: CLAIM.greaseBrand, version: CLAIM.greaseVersion + '.0.0.0' }, { brand: 'Chromium', version: CLAIM.chromeFull }];
    uaMeta = { brands, fullVersionList: full, fullVersion: CLAIM.chromeFull, platform: real.platform, platformVersion: real.platformVersion || '',
      architecture: real.architecture || '', model: real.model || '', mobile: false, bitness: real.bitness || '', wow64: !!real.wow64 };
    for (const w of webContents.getAllWebContents()) if (/^https?:/.test(w.getURL()) && !isSignin(w.getURL())) applyIdentity(w);
  }
  const [low, high] = sets(brands, full), [realLow, realHigh] = sets(real.brands, real.fullVersionList || []);
  hintSets = { low, high, realLow, realHigh };
}

// With the built-in blocker, Electron's own request hooks are in use and extensions can't
// see requests, so the same hints are added here instead.
const HINTS_HIGH = /(^|\.)(google\.[a-z.]+|youtube\.com|gstatic\.com|googleapis\.com|googleusercontent\.com|withgoogle\.com|blogger\.com|gmail\.com)$/i;
function addHintHeaders(details, cb) {
  const sets = hintSets;
  if (!sets || !/^https:/.test(details.url)) return cb({});
  const frame = details.resourceType === 'mainFrame' || details.resourceType === 'subFrame';
  let google = false; try { google = HINTS_HIGH.test(new URL(details.url).hostname); } catch {}
  if (!frame && !google) return cb({});
  let signin = false;
  try { const wc = details.webContentsId && webContents.fromId(details.webContentsId); signin = !!(wc && wc.__driftSignin); } catch {}
  const h = details.requestHeaders, have = new Set(Object.keys(h).map(k => k.toLowerCase()));
  const add = (o) => { for (const [k, v] of Object.entries(o)) if (!have.has(k)) h[k] = v; };
  add(signin ? sets.realLow : sets.low);
  if (google) add(signin ? sets.realHigh : sets.high);
  cb({ requestHeaders: h });
}

// uBlock Origin is loaded before its filter lists are: pages opened before then aren't
// filtered. Wait for it to say it's ready, up to 1.2 s (startup also gives up after 2 s overall).
async function uboFilterReady(id, ms = 1200) {
  const prefix = `chrome-extension://${id}/`;
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    const bg = webContents.getAllWebContents().find(w => w.getType() === 'backgroundPage' && w.getURL().startsWith(prefix));
    if (bg) { try { if (await bg.executeJavaScript('!!(self.µBlock && self.µBlock.readyToFilter)')) { PERF(`uBO filtering after ${Date.now() - t0}ms`); return; } } catch {} }
    await new Promise(r => setTimeout(r, 4));   // each check is a quick round trip; the first page waits on this
  }
}
async function loadUbo() {
  if (uboId) return;
  try {
    let dir; try { dir = await ensureUboDir(); } catch (e) { console.error('[shields] unpacking uBlock Origin failed:', e.message); dir = uboPath(); }
    const ext = await extApi().loadExtension(dir, { allowFileAccess: true });
    uboId = ext.id; PERF('uBO extension loaded');
    unloadHintsExt();   // uBO's background page carries the hints helper
    await bgReady(ext.id); PERF('uBO background page loaded');
    await uboFilterReady(ext.id);
    console.log('[shields] uBlock Origin', ext.version, 'loaded');
  } catch (e) { console.error('[shields] could not load uBlock Origin:', e.message); }
  sendExtensions(); push();
}
function unloadUbo(keepHints = true) {
  if (!uboId) return;
  try { extApi().removeExtension(uboId); } catch {}
  uboId = null;
  if (keepHints) loadHintsExt();
  sendExtensions(); push();
}

// Chromium lets either the app or extensions see network requests, not both, so only one
// blocking engine runs at a time. uBlock Origin is the default; the built-in one is lighter.
async function initShields() {
  if (settings.shieldsEngine === 'ubo') {
    if (settings.shields) await loadUbo(); else await loadHintsExt();
    return;
  }
  try {
    const { ElectronBlocker } = require('@ghostery/adblocker-electron');
    const cache = file('adblock-engine.bin');
    blocker = await ElectronBlocker.fromPrebuiltAdsAndTracking(net.fetch.bind(net), {
      path: cache,
      read: (p) => fs.promises.readFile(p),
      write: (p, buf) => fs.promises.writeFile(p, buf),
    });
    // Per-site allowlist: skip blocking when the tab's site has shields down.
    const tabUrlFor = (wcId) => { const t = wcToTab.get(wcId); return t ? t.url : ''; };
    const origReq = blocker.onBeforeRequest;
    blocker.onBeforeRequest = (details, cb) => {
      if (details.webContentsId && !shieldsOnFor(tabUrlFor(details.webContentsId))) return cb({});
      if (details.resourceType === 'mainFrame') return cb({});
      return origReq(details, cb);
    };
    const origHdr = blocker.onHeadersReceived;
    blocker.onHeadersReceived = (details, cb) => {
      if (details.webContentsId && !shieldsOnFor(tabUrlFor(details.webContentsId))) return cb({});
      return origHdr(details, cb);
    };
    const origCos = blocker.onInjectCosmeticFilters;
    blocker.onInjectCosmeticFilters = (event, url, msg) => {
      try { if (!shieldsOnFor(event.sender.getURL())) return undefined; } catch {}
      return origCos(event, url, msg);
    };
    blocker.on('request-blocked', (req) => noteBlocked(wcToTab.get(req.tabId)));
    if (settings.shields) blocker.enableBlockingInSession(session.defaultSession);
    session.defaultSession.webRequest.onBeforeSendHeaders(addHintHeaders);
    console.log('[shields] ready');
  } catch (e) {
    console.error('[shields] could not load filter lists:', e.message);
  }
}

function setShieldsGlobal(on) {
  settings.shields = on; saveSettings();
  setPrivateShields(on);
  if (settings.shieldsEngine === 'ubo') { on ? loadUbo() : unloadUbo(); push(); return; }
  if (!blocker) { if (on) initShields(); return; }
  try {
    if (on) blocker.enableBlockingInSession(session.defaultSession);
    else blocker.disableBlockingInSession(session.defaultSession);
  } catch {}
  push();
}
// Private windows always use the built-in blocker; it follows the main switch.
function setPrivateShields(on) {
  if (!privateBlocker || !privateSes) return;
  try { if (on) privateBlocker.enableBlockingInSession(privateSes); else privateBlocker.disableBlockingInSession(privateSes); } catch {}
}

async function setShieldsEngine(engine) {
  if (engine === settings.shieldsEngine) return;
  settings.shieldsEngine = engine; saveSettings();
  if (engine === 'ubo') {
    if (blocker) { try { blocker.disableBlockingInSession(session.defaultSession); } catch {} }
    session.defaultSession.webRequest.onBeforeSendHeaders(null);
    if (settings.shields) await loadUbo(); else await loadHintsExt();
  } else {
    unloadUbo(false);
    unloadHintsExt();   // extensions can't see requests with the built-in blocker; it adds the hints itself
    if (blocker) { if (settings.shields) blocker.enableBlockingInSession(session.defaultSession); session.defaultSession.webRequest.onBeforeSendHeaders(addHintHeaders); }
    else await initShields();
  }
  for (const t of allTabs()) if (t.view && !isInternal(t.url)) t.view.webContents.reload();
  push();
}

function toggleSiteShields() {
  const t = activeTab(); if (!t) return;
  const h = hostOf(t.url); if (!h) return;
  if (!settings.shields) { setShieldsGlobal(true); settings.shieldsAllow = settings.shieldsAllow.filter(x => x !== h); }
  else if (settings.shieldsAllow.includes(h)) settings.shieldsAllow = settings.shieldsAllow.filter(x => x !== h);
  else settings.shieldsAllow.push(h);
  saveSettings();
  if (t.view) t.view.webContents.reload();
  push();
}

// ---------------------------------------------------------------------------
// Chrome extensions
// ---------------------------------------------------------------------------

const extApi = () => session.defaultSession.extensions || session.defaultSession;

// Resolve "__MSG_name__" strings from an extension's _locales folder.
function localize(str, ext) {
  const m = /^__MSG_(.+)__$/.exec(str || '');
  if (!m) return str || '';
  const key = m[1].toLowerCase();
  const locales = [app.getLocale().replace('-', '_'), app.getLocale().split('-')[0], ext.manifest.default_locale, 'en'];
  for (const loc of locales) {
    if (!loc) continue;
    try {
      const msgs = JSON.parse(fs.readFileSync(path.join(ext.path, '_locales', loc, 'messages.json'), 'utf8'));
      const hit = Object.entries(msgs).find(([k]) => k.toLowerCase() === key);
      if (hit) return hit[1].message;
    } catch {}
  }
  return str;
}

function describePermissions(manifest) {
  const perms = new Set(manifest.permissions || []);
  const hosts = [...(manifest.host_permissions || []), ...((manifest.content_scripts || []).flatMap(c => c.matches || []))];
  const lines = [];
  if (hosts.some(h => h === '<all_urls>' || /^\*:\/\/\*\//.test(h) || /^https?:\/\/\*\//.test(h))) lines.push('Read and change all your data on all websites');
  else if (hosts.length) {
    const sites = [...new Set(hosts.map(h => h.replace(/^\*?:?\/\/|^https?:\/\//, '').replace(/\/.*$/, '').replace(/^\*\./, '')))].slice(0, 5);
    lines.push('Read and change your data on ' + sites.join(', '));
  }
  if (perms.has('tabs') || perms.has('history')) lines.push('Read your browsing history');
  if (perms.has('downloads')) lines.push('Manage your downloads');
  if (perms.has('cookies')) lines.push('Read and change cookies');
  if (perms.has('clipboardRead')) lines.push('Read data you copy and paste');
  if (perms.has('notifications')) lines.push('Show notifications');
  if (perms.has('declarativeNetRequest') || perms.has('webRequest')) lines.push('Block content on any page');
  return lines.length ? 'It can:\n• ' + lines.join('\n• ') : 'It needs no special permissions.';
}

function listExtensions() {
  let all = [];
  try { all = extApi().getAllExtensions(); } catch {}
  const hp = hintsPath();
  return all.filter(e => path.resolve(e.path || '') !== path.resolve(hp)).map(e => {
    const m = e.manifest || {};
    const opt = (m.options_ui && m.options_ui.page) || m.options_page || '';
    return {
      id: e.id, name: localize(m.name || e.name, e), version: e.version,
      description: localize(m.description, e),
      options: opt ? `chrome-extension://${e.id}/${opt.replace(/^\//, '')}` : '',
      unpacked: settings.unpacked.includes(e.path),
      builtin: e.id === uboId,
      hasAction: !!(m.action || m.browser_action),
      hidden: !settings.pinnedActions.includes(e.id),
    };
  }).sort((a, b) => a.name.localeCompare(b.name));
}
const sendExtensions = debounce(() => sendAll('extensions', listExtensions()), 100);
function sendExtensionsTo(c) { if (c.ui && !c.ui.webContents.isDestroyed()) c.ui.webContents.send('extensions', listExtensions()); }

async function startWorker(ext) {
  if (ext && ext.manifest.manifest_version === 3 && ext.manifest.background && ext.manifest.background.service_worker) {
    await session.defaultSession.serviceWorkers.startWorkerForScope(`chrome-extension://${ext.id}`).catch(() => {});
  }
}

// ---------------------------------------------------------------------------
// Extension data housekeeping (runs before any extension loads)
// ---------------------------------------------------------------------------

const UBO_ID = 'kfjbnefaejpefdfmciibdijcalgdfaec';   // fixed by the "key" in extensions/ublock/manifest.json

// The ID Chromium gives an unpacked extension: a hash of its folder path.
function unpackedExtensionId(dir) {
  const h = require('crypto').createHash('sha256').update(Buffer.from(path.resolve(dir), process.platform === 'win32' ? 'utf16le' : 'utf8')).digest('hex').slice(0, 32);
  return [...h].map(c => String.fromCharCode(97 + parseInt(c, 16))).join('');
}
function extDataDirs(id) {
  return [path.join(userData(), 'Local Extension Settings', id),
    path.join(userData(), 'IndexedDB', `chrome-extension_${id}_0.indexeddb.leveldb`),
    path.join(userData(), 'IndexedDB', `chrome-extension_${id}_0.indexeddb.blob`)];
}
function dirSize(d) { let n = 0; try { for (const f of fs.readdirSync(d, { withFileTypes: true })) n += f.isFile() ? fs.statSync(path.join(d, f.name)).size : dirSize(path.join(d, f.name)); } catch {} return n; }
function rmData(id) { for (const d of extDataDirs(id)) { try { fs.rmSync(d, { recursive: true, force: true }); } catch (e) { console.error('[ext] cleanup', e.message); } } }

function tidyExtensionData() {
  const les = path.join(userData(), 'Local Extension Settings');
  // 1. A separately loaded copy of uBlock Origin duplicates the built-in one (and older
  //    copies grow without bound): stop loading it and delete its data.
  const keep = [];
  for (const dir of settings.unpacked) {
    let name = '';
    try { name = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8')).name || ''; } catch {}
    if (/^uBlock Origin/i.test(name)) { rmData(unpackedExtensionId(dir)); console.log('[ext] removed duplicate uBlock Origin', dir); }
    else keep.push(dir);
  }
  if (keep.length !== settings.unpacked.length) { settings.unpacked = keep; writeJSON('settings.json', settings); }

  // 2. Before uBO had a fixed ID, each install location got fresh uBO settings. Carry the most
  //    recent ones over once, then remove the orphaned copies.
  if (fs.existsSync(path.join(les, UBO_ID))) return;
  let installed = [];
  try { installed = fs.readdirSync(path.join(userData(), 'Extensions')); } catch {}
  const exclude = new Set([UBO_ID, ...installed, ...settings.unpacked.map(unpackedExtensionId)]);
  let orphans = [];
  try {
    orphans = fs.readdirSync(les).filter(id => /^[a-p]{32}$/.test(id) && !exclude.has(id))
      .map(id => ({ id, mtime: fs.statSync(path.join(les, id)).mtimeMs, size: dirSize(path.join(les, id)) }))
      .filter(o => o.size > 500000);            // uBO data is megabytes; tiny dirs are other extensions
  } catch {}
  if (!orphans.length) return;
  const src = orphans.sort((a, b) => b.mtime - a.mtime)[0];
  try {
    const [fromLes, fromIdb, fromBlob] = extDataDirs(src.id), [toLes, toIdb, toBlob] = extDataDirs(UBO_ID);
    fs.cpSync(fromLes, toLes, { recursive: true });
    if (fs.existsSync(fromIdb)) fs.cpSync(fromIdb, toIdb, { recursive: true });
    if (fs.existsSync(fromBlob)) fs.cpSync(fromBlob, toBlob, { recursive: true });
    for (const lock of ['LOCK']) { try { fs.rmSync(path.join(toLes, lock), { force: true }); } catch {} }
    console.log('[ext] carried uBlock Origin settings over from', src.id);
    for (const o of orphans) rmData(o.id);
  } catch (e) { console.error('[ext] uBO settings migration failed:', e.message); }
}

// Extensions you removed whose folder Windows wouldn't let go of at the time (a file still in
// use): deleted before extensions load, or they'd come back at the next start.
function finishRemovals() {
  const left = [];
  for (const id of settings.removedExtensions || []) {
    if (!/^[a-p]{32}$/.test(id)) continue;
    const dir = path.join(app.getPath('userData'), 'Extensions', id);
    try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 }); } catch (e) { console.error('[extensions] still can\'t delete', id, e.message); }
    if (fs.existsSync(dir)) left.push(id);
  }
  if ((settings.removedExtensions || []).length !== left.length) { settings.removedExtensions = left; saveSettings(); }
}

// ---------------------------------------------------------------------------
// Manifest V3 background workers can't get the browser APIs Drift implements (Electron runs no
// preload in extension service workers), so extensions that need them (those with a side
// panel) get a small helper: drift-shim.js runs before their worker and passes those calls to a
// hidden page of the same extension (drift-bridge.html), where the APIs work.
// ---------------------------------------------------------------------------
const SW_FILES = { 'drift-shim.js': 'shim.js', 'drift-bridge.html': 'bridge.html', 'drift-bridge.js': 'bridge.js' };
function needsSwShim(m) {
  return m && m.manifest_version === 3 && m.background && typeof m.background.service_worker === 'string'
    && ((m.permissions || []).includes('sidePanel') || !!m.side_panel);
}
// Adds (or refreshes) the helper in an extension folder. Returns true if the manifest changed.
function prepareSwShim(dir) {
  const mf = path.join(dir, 'manifest.json');
  let m; try { m = JSON.parse(fs.readFileSync(mf, 'utf8').replace(/^\uFEFF/, '')); } catch { return false; }
  if (!needsSwShim(m)) return false;
  try {
    for (const [to, from] of Object.entries(SW_FILES)) {
      const src = fs.readFileSync(path.join(__dirname, 'ext-sw', from));
      const dst = path.join(dir, to);
      let same = false; try { same = fs.readFileSync(dst).equals(src); } catch {}
      if (!same) fs.writeFileSync(dst, src);
    }
    if (m.background.service_worker === 'drift-sw.js') return false;
    const orig = m.background.service_worker.replace(/^\/+/, '');
    const isModule = m.background.type === 'module';
    fs.writeFileSync(path.join(dir, 'drift-sw.js'), isModule
      ? `import './drift-shim.js';\nimport './${orig}';\n`
      : `importScripts('drift-shim.js', ${JSON.stringify(orig)});\n`);
    fs.writeFileSync(path.join(dir, 'drift-sw.json'), JSON.stringify({ original: orig }));
    m.background.service_worker = 'drift-sw.js';
    fs.writeFileSync(mf, JSON.stringify(m, null, 2));
    console.log('[ext] added the worker helper to', dir);
    return true;
  } catch (e) { console.error('[ext] worker helper', dir, e.message); return false; }
}
function prepareAllSwShims() {
  const root = path.join(userData(), 'Extensions');
  let ids = []; try { ids = fs.readdirSync(root); } catch {}
  for (const id of ids) {
    let vers = []; try { vers = fs.readdirSync(path.join(root, id)); } catch {}
    for (const v of vers) prepareSwShim(path.join(root, id, v));
  }
  for (const dir of settings.unpacked || []) prepareSwShim(dir);
}
const swBridges = new Map();   // extension id -> hidden helper page
function startSwBridge(ext) {
  if (!ext || swBridges.has(ext.id) || !ext.manifest || ext.manifest.background?.service_worker !== 'drift-sw.js') return;
  const v = new WebContentsView({ webPreferences: { session: session.defaultSession, sandbox: true, contextIsolation: true } });
  swBridges.set(ext.id, v);
  const wc = v.webContents;
  wc.on('render-process-gone', () => { stopSwBridge(ext.id); setTimeout(() => { const e = extApi().getExtension(ext.id); if (e) startSwBridge(e); }, 3000); });
  wc.loadURL(`chrome-extension://${ext.id}/drift-bridge.html`).catch(() => {});
}
function stopSwBridge(id) { const v = swBridges.get(id); swBridges.delete(id); if (v) try { v.webContents.close(); } catch {} }
async function onExtLoadedSw(ext) {
  if (!ext) return;
  if (needsSwShim(ext.manifest) && prepareSwShim(ext.path)) {
    // Just installed or updated: load it again with the helper in place (its helper page is
    // closed first, so nothing of it is left asking for events while it's away).
    setTimeout(async () => {
      stopSwBridge(ext.id);
      try {
        extApi().removeExtension(ext.id);
        const e2 = await extApi().loadExtension(ext.path, { allowFileAccess: true });
        startSwBridge(e2);
        await startWorker(e2).catch(() => {});
      } catch (e) { console.error('[ext] reload with helper', e.message); }
    }, 50);
    return;
  }
  startSwBridge(ext);
}

async function setupExtensions(ses) {
  try { tidyExtensionData(); } catch (e) { console.error('[ext] housekeeping', e.message); }
  try { prepareAllSwShims(); } catch (e) { console.error('[ext] worker helpers', e.message); }
  try { finishRemovals(); } catch (e) { console.error('[ext] removals', e.message); }
  extensions = new ElectronChromeExtensions({
    session: ses,
    // chrome.tabs.create → a Drift tab
    async createTab(details) {
      // In the window the extension asked for, else the one in use.
      const target = (details.windowId && windows.find(c => c.win && !c.win.isDestroyed() && c.win.id === details.windowId)) || lastFocused || windows[0];
      if (target) useWin(target);
      const tab = createTab(details.url || NEWTAB, { activate: details.active !== false });
      if (!tab.view) ensureView(tab);
      return [tab.view.webContents, win];
    },
    // (Drift's own activate() tells the library too, which calls back here; skip that echo.)
    selectTab(wc) { const t = wcToTab.get(wc.id); if (t) { useTab(t); if (t.id !== activeId) activate(t.id); } },
    // chrome.tabs.remove, and also called when a page closes itself (window.close()).
    removeTab(wc) {
      try {
        const t = wcToTab.get(wc.id);
        if (t) setImmediate(() => { if (useTab(t) && tabs.includes(t)) closeTab(t.id); });
      } catch (e) { console.error('[tabs] removeTab', e); }
    },
    // chrome.windows.create → a new Drift window
    async createWindow(details) {
      const ctx = createWindow({ urls: [].concat(details.url || []).filter(Boolean) });
      return ctx.win;
    },
    removeWindow(w) { const c = ctxOfWin(w); if (c && c.win && !c.win.isDestroyed()) c.win.close(); },
    async requestPermissions(ext, perms) {
      const r = await askBox(win, {
        type: 'question', buttons: ['Allow', 'Deny'], defaultId: 0, cancelId: 1,
        message: `${localize(ext.name, ext)} wants additional access`,
        detail: [...(perms.permissions || []), ...(perms.origins || [])].join('\n'),
      });
      return r.response === 0;
    },
  });
  ElectronChromeExtensions.handleCRXProtocol(ses);
  setupExtSidePanels();
  extApi().on('extension-loaded', sendExtensions);
  extApi().on('extension-unloaded', sendExtensions);
  extApi().on('extension-loaded', (_e, ext) => onExtLoadedSw(ext));
  extApi().on('extension-unloaded', (_e, ext) => { if (ext) stopSwBridge(ext.id); });

  try {
    await installChromeWebStore({
      session: ses,
      // Ask before installing, like Chrome's "Add extension?" prompt.
      beforeInstall: async (d) => {
        const r = await askBox(win, {
          type: 'question', buttons: ['Add extension', 'Cancel'], defaultId: 0, cancelId: 1,
          title: 'Add extension', message: `Add “${d.localizedName}” to Drift?`,
          detail: describePermissions(d.manifest), icon: d.icon && !d.icon.isEmpty() ? d.icon : undefined,
        });
        return { action: r.response === 0 ? 'allow' : 'deny' };
      },
    });
  } catch (e) { console.error('[extensions] web store setup failed:', e.message); }

  for (const dir of settings.unpacked) {
    try { await startWorker(await extApi().loadExtension(dir, { allowFileAccess: true })); }
    catch (e) { console.error('[extensions] could not load', dir, e.message); }
  }
}

// chrome.sidePanel: an extension's panel opens in Drift's side panel (of the window it asks for).
const extPanels = new Map();   // extension id -> { openOnClick, path, enabled }
function extPanelOf(id) { if (!extPanels.has(id)) extPanels.set(id, { openOnClick: false, path: '', enabled: true }); return extPanels.get(id); }
function extPanelUrl(id) {
  const ext = extApi().getExtension(id); if (!ext) return '';
  const p = extPanelOf(id).path || (ext.manifest.side_panel && ext.manifest.side_panel.default_path) || '';
  return p ? `chrome-extension://${id}/${String(p).replace(/^\/+/, '')}` : '';
}
function openExtPanel(id, windowId, toggle) {
  const url = extPanelUrl(id); if (!url || !extPanelOf(id).enabled) return false;
  const c = (windowId && windows.find(x => x.win && !x.win.isDestroyed() && x.win.id === windowId)) || (lastFocused && windows.includes(lastFocused) ? lastFocused : windows[0]);
  if (!c) return false;
  useWin(c);
  const st = c.side && c.side.open && c.side.tab;
  if (toggle && st && st.url.startsWith(`chrome-extension://${id}/`)) { setSidePanel(false); return true; }
  setSidePanel(true, url, { temp: true });
  return true;
}
function setupExtSidePanels() {
  const handle = extensions.ctx.router.apiHandler();
  handle('sidePanel.setPanelBehavior', ({ extension }, b = {}) => { if (b && 'openPanelOnActionClick' in b) extPanelOf(extension.id).openOnClick = !!b.openPanelOnActionClick; });
  handle('sidePanel.getPanelBehavior', ({ extension }) => ({ openPanelOnActionClick: extPanelOf(extension.id).openOnClick }));
  handle('sidePanel.setOptions', ({ extension }, o = {}) => {
    const p = extPanelOf(extension.id);
    if (o && typeof o.path === 'string') p.path = o.path;
    if (o && typeof o.enabled === 'boolean') { p.enabled = o.enabled; if (!o.enabled) for (const c of windows) { const t = c.side && c.side.open && c.side.tab; if (t && t.url.startsWith(`chrome-extension://${extension.id}/`)) { useWin(c); setSidePanel(false); } } }
  });
  handle('sidePanel.getOptions', ({ extension }) => { const p = extPanelOf(extension.id); return { path: extPanelUrl(extension.id).replace(/^chrome-extension:\/\/[^/]+\//, ''), enabled: p.enabled }; });
  handle('sidePanel.open', ({ extension }, o = {}) => { openExtPanel(extension.id, o && o.windowId); });
  handle('sidePanel.close', ({ extension }, o = {}) => {
    for (const c of windows) { if (o && o.windowId && c.win && c.win.id !== o.windowId) continue; const t = c.side && c.side.open && c.side.tab; if (t && t.url.startsWith(`chrome-extension://${extension.id}/`)) { useWin(c); setSidePanel(false); } }
  });
  handle('sidePanel.getLayout', () => ({ side: 'right' }));
  // The toolbar button opens the panel when the extension asked for that.
  const ba = extensions.api.browserAction, click = ba.activateClick.bind(ba);
  ba.activateClick = (d) => {
    const p = d && extPanels.get(d.extensionId);
    if (p && p.openOnClick && openExtPanel(d.extensionId, null, true)) return;
    return click(d);
  };
}

async function removeExtension(id) {
  if (id === uboId) return;   // built in: turned off from Settings → Shields instead
  const ext = extApi().getExtension(id); if (!ext) return;
  const name = localize(ext.manifest.name || ext.name, ext);
  const r = await askBox(win, { type: 'question', buttons: ['Remove', 'Cancel'], defaultId: 0, cancelId: 1, message: `Remove “${name}”?` });
  if (r.response !== 0) return;
  if (settings.unpacked.includes(ext.path)) {
    extApi().removeExtension(id);
    settings.unpacked = settings.unpacked.filter(p => p !== ext.path); saveSettings();
  } else {
    try { await uninstallExtension(id, { session: session.defaultSession }); }
    catch (e) { console.error('[extensions] uninstall failed', e.message); extApi().removeExtension(id); }
    // Folder still there (Windows held on to a file): finish at the next start, before loading.
    if (fs.existsSync(path.join(app.getPath('userData'), 'Extensions', id)) && !settings.removedExtensions.includes(id)) { settings.removedExtensions.push(id); saveSettings(); }
  }
  settings.hiddenActions = settings.hiddenActions.filter(x => x !== id);
  settings.pinnedActions = settings.pinnedActions.filter(x => x !== id); saveSettings();
  sendExtensions();
}

async function loadUnpacked() {
  const dlgCtx = cur;   // the dialog stays open while other windows' events change the current one
  const r = await dialog.showOpenDialog(win, { title: 'Choose an extension folder (with manifest.json)', properties: ['openDirectory'] });
  if (r.canceled || !r.filePaths[0]) return; if (!windows.includes(dlgCtx)) return; useWin(dlgCtx);
  const dir = r.filePaths[0];
  try {
    const ext = await extApi().loadExtension(dir, { allowFileAccess: true });
    await startWorker(ext);
    if (!settings.unpacked.includes(dir)) { settings.unpacked.push(dir); saveSettings(); }
    sendExtensions();
  } catch (e) {
    askBox(win, { type: 'error', message: "Couldn't load that extension", detail: e.message });
  }
}

// ---------------------------------------------------------------------------
// Permissions — ask the user instead of Electron's default "allow everything"
// ---------------------------------------------------------------------------

const AUTO_ALLOW = new Set(['fullscreen', 'clipboard-sanitized-write', 'pointerLock']);
const ASK = {
  media: 'use your camera or microphone', geolocation: 'know your location',
  notifications: 'show notifications', 'clipboard-read': 'read your clipboard',
  'display-capture': 'share your screen', midi: 'use MIDI devices', midiSysex: 'control MIDI devices',
  'idle-detection': 'know when you are idle', keyboardLock: 'capture your keyboard',
  'storage-access': 'use cookies across sites', 'top-level-storage-access': 'use cookies across sites',
};

// store: where answers are kept (a private session keeps its own, in memory only).
function setupPermissions(ses, store) {
  const P = () => store || settings.permissions;
  const save = () => { if (!store) saveSettings(); };
  ses.setPermissionRequestHandler(async (wc, perm, cb, details) => {
    if (ctxOfUi(wc)) return cb(false);
    const from = wcToTab.get(wc.id); if (from) useTab(from);
    if (AUTO_ALLOW.has(perm)) return cb(true);
    if (!ASK[perm]) return cb(false);
    // Notification requests a page makes without being clicked are blocked without asking:
    // "click Allow to continue" scam pages use them to push fake virus alerts later.
    if (perm === 'notifications' && !(wc.__act && Date.now() - wc.__act < 5000) && !(`${(() => { try { return new URL(details.requestingUrl || wc.getURL()).origin; } catch { return ''; } })()}|notifications` in P())) {
      console.log(`[permissions] notifications request without a click blocked: ${hostOf(details.requestingUrl || wc.getURL())}`);
      return cb(false);
    }
    let origin = '';
    try { origin = new URL(details.requestingUrl || wc.getURL()).origin; } catch {}
    const key = `${origin}|${perm}`;
    if (key in P()) return cb(P()[key]);
    const r = await askBox(win, {
      kind: 'card',
      type: 'question', buttons: ['Allow', 'Block'], defaultId: 1, cancelId: 1,
      title: 'Permission request', message: `${hostOf(origin) || 'This site'} wants to ${ASK[perm]}`,
      checkboxLabel: 'Remember my choice for this site', checkboxChecked: true,
    });
    const allow = r.response === 0;
    if (r.checkboxChecked) { P()[key] = allow; save(); }
    cb(allow);
  });
  ses.setPermissionCheckHandler((wc, perm, origin) => {
    if (AUTO_ALLOW.has(perm)) return true;
    // Same spelling as saved choices ("https://site.com", no trailing slash): without this,
    // notifications you'd allowed were reported to the site as blocked.
    try { origin = new URL(origin).origin; } catch {}
    return P()[`${origin}|${perm}`] === true;
  });
}

// Site info (the lock icon): remember each site's certificate as Chromium verifies it.
// -3 tells Chromium to keep its own verdict; this only records what it saw.
const certs = new Map();   // hostname -> certificate summary
function setupCertificates(ses) {
  ses.setCertificateVerifyProc((req, cb) => {
    try {
      const c = req.certificate;
      if (c) {
        certs.set(req.hostname, {
          subject: (c.subject && c.subject.commonName) || c.subjectName || '',
          issuer: (c.issuer && (c.issuer.organizations && c.issuer.organizations[0] || c.issuer.commonName)) || c.issuerName || '',
          issuerCN: (c.issuer && c.issuer.commonName) || '',
          validStart: c.validStart * 1000, validExpiry: c.validExpiry * 1000,
          fingerprint: c.fingerprint || '', ok: req.errorCode === 0, error: req.errorCode === 0 ? '' : req.verificationResult,
        });
        if (certs.size > 500) certs.delete(certs.keys().next().value);
      }
    } catch {}
    cb(-3);
  });
}
// Permission rows shown in site info: the common ones always, plus any others the site was asked about.
const SITE_PERMS = [['media', 'Camera & microphone'], ['geolocation', 'Location'], ['notifications', 'Notifications'], ['clipboard-read', 'Clipboard'], ['display-capture', 'Screen sharing']];
async function siteInfo() {
  const t = activeTab();
  if (!t || !t.view || !/^https?:/.test(t.url)) return null;
  const u = new URL(t.url), origin = u.origin;
  const perms = SITE_PERMS.map(([perm, label]) => ({ perm, label }));
  const store = permStore(), ses = t.view.webContents.session;
  for (const key of Object.keys(store)) {
    const [o, perm] = key.split('|');
    if (o === origin && !perms.some(p => p.perm === perm)) perms.push({ perm, label: ASK[perm] ? ASK[perm].replace(/^\w/, c => c.toUpperCase()) : perm });
  }
  for (const p of perms) { const v = store[`${origin}|${p.perm}`]; p.value = v === true ? 'allow' : v === false ? 'block' : 'ask'; }
  let cookies = 0;
  try { const base = u.hostname.replace(/^www\./, ''); cookies = (await ses.cookies.get({ domain: base })).length; } catch {}
  return {
    origin, host: u.hostname.replace(/^www\./, ''), secure: u.protocol === 'https:',
    cert: u.protocol === 'https:' ? certs.get(u.hostname) || null : null,
    perms, cookies, blocked: t.blocked || 0, zaps: (settings.zaps[zapHost(t.url)] || []).length, shields: shieldsOnFor(t.url, !!cur.private), ubo: settings.shieldsEngine === 'ubo' && !!uboId && !cur.private,
  };
}
// The current window's saved site permissions (a private window keeps its own, in memory).
function permStore() { return cur && cur.private ? privatePerms : settings.permissions; }
async function clearSiteData(origin, ses = session.defaultSession) {
  let u; try { u = new URL(origin); } catch { return false; }
  if (!/^https?:$/.test(u.protocol)) return false;
  const base = u.hostname.replace(/^www\./, '');
  try {
    for (const c of await ses.cookies.get({ domain: base })) {
      const url = `${c.secure ? 'https' : 'http'}://${c.domain.replace(/^\./, '')}${c.path}`;
      await ses.cookies.remove(url, c.name).catch(() => {});
    }
    for (const o of new Set([u.origin, `${u.protocol}//www.${base}`, `${u.protocol}//${base}`])) {
      await ses.clearStorageData({ origin: o, storages: ['localstorage', 'indexdb', 'cachestorage', 'serviceworkers', 'websql', 'filesystem', 'shadercache'] }).catch(() => {});
    }
    return true;
  } catch { return false; }
}

// ---------------------------------------------------------------------------
// Downloads
// ---------------------------------------------------------------------------

// File types that run code when opened. The doubled-extension trick (invoice.pdf.exe) ends in
// one of these too.
const RISKY_EXT = /\.(exe|msi|msix|msixbundle|appx|appxbundle|bat|cmd|com|scr|pif|cpl|vbs|vbe|js|jse|wsf|wsh|ps1|psm1|psd1|hta|jar|lnk|url|reg|dll|sys|iso|img|vhd|vhdx|application|gadget|msc|inf|chm)$/i;
// Archives and macro-enabled Office files: common wrappers for malware.
const ARCHIVE_EXT = /\.(zip|rar|7z|cab|gz|tgz|tar|bz2|xz|ace|arj|apk|docm|dotm|xlsm|xltm|xlam|pptm|potm|ppsm)$/i;
const dlReserved = new Set();   // file names given to downloads that haven't finished
// Download sorting (setting): each kind of file gets its own folder inside Downloads.
const DL_KINDS = [
  ['Videos', /\.(mp4|mkv|webm|mov|avi|wmv|m4v|flv|ts)$/i],
  ['Images', /\.(jpe?g|png|gif|webp|avif|bmp|svg|heic|tiff?|ico)$/i],
  ['Music', /\.(mp3|flac|wav|m4a|aac|ogg|opus|wma)$/i],
  ['Documents', /\.(pdf|docx?|xlsx?|pptx?|txt|rtf|csv|odt|ods|odp|md|epub)$/i],
  ['Installers', /\.(exe|msi|msix|appx|appxbundle|msixbundle)$/i],
  ['Archives', /\.(zip|rar|7z|tar|gz|tgz|bz2|xz|iso)$/i],
];
function downloadFolderFor(name) {
  const root = app.getPath('downloads');
  if (!settings.dlSort) return root;
  const k = DL_KINDS.find(([, re]) => re.test(name || ''));
  if (!k) return root;
  const dir = path.join(root, k[0]);
  try { fs.mkdirSync(dir, { recursive: true }); return dir; } catch { return root; }
}
// The downloads list survives restarts (finished, cancelled and failed ones; not the file data).
const saveDownloads = debounceSave(() => writeJSON('downloads.json', downloads.filter(d => d.state !== 'progressing' && !d.private).slice(0, 60)
  .map(d => ({ id: d.id, name: d.name, path: d.path, url: d.url || '', received: d.received, total: d.total, state: d.state, started: d.started || 0, finished: d.finished || 0 }))), 1000);
function loadDownloads() {
  for (const d of readJSON('downloads.json', [])) {
    if (!d || typeof d.path !== 'string' || typeof d.name !== 'string') continue;
    downloads.push({ ...d, seen: true, wid: 0, missing: !!d.missing });
  }
  checkDownloadFiles().then((c) => { if (c) push(); });
}
// Has a finished file been moved or deleted since? (Checked when you look at the list.) In the
// background: a file on a network drive or an unplugged USB stick can take seconds to answer.
async function checkDownloadFiles() {
  const list = downloads.filter(d => d.state === 'completed' && typeof d.path === 'string');
  const gone = await Promise.all(list.map(d => fs.promises.access(d.path).then(() => false, () => true)));
  let changed = false;
  list.forEach((d, i) => { if (gone[i] !== !!d.missing) { d.missing = gone[i]; changed = true; } });
  return changed;
}
const blockedDownloads = new Map();   // token -> { item, register, expire }: downloads held for having no click
function setupDownloads(ses) {
  ses.on('will-download', (e, item, fromWc) => {
    // No-download sites (Settings → Privacy): nothing downloads while you're on one of them
    // (the page that started it, or the tab it's in), or from one of them, whatever you click.
    {
      const pageOf = (w) => { try { return w && !w.isDestroyed() ? w.getURL() : ''; } catch { return ''; } };
      const t = fromWc && wcToTab.get(fromWc.id);
      const urls = [pageOf(fromWc), t ? t.url : '', item.getURL(), ...(item.getURLChain ? item.getURLChain() : [])];
      const hit = urls.find(u => isBlockedUrl(u) || isBlockSiteUrl(u));
      if (hit) {
        e.preventDefault();
        const c = (t && ctxOfTab(t)) || cur;
        if (c && c.ui && !c.ui.webContents.isDestroyed()) c.ui.webContents.send('toast', { text: `Download blocked on ${hostOf(pageOf(fromWc) || hit)}: ${item.getFilename()}`, icon: 'shield', ms: 6000 });
        return;
      }
    }
    // Belongs to the window whose page started it.
    const from = fromWc && wcToTab.get(fromWc.id);
    // Alt+click on a link downloads the page in Chromium; Drift opens Glance instead. Usually
    // page-preload.js catches the click first; this covers links it can't see (in embedded
    // frames, Drift's own pages). Recognised as: a web page (not a file the site sends as a
    // download) saved right after a click.
    const disp = (() => { try { return item.getContentDisposition() || ''; } catch { return ''; } })();
    if (from && fromWc.__leftDown && Date.now() - fromWc.__leftDown < 2500 && /^https?:/i.test(item.getURL())
      && /^(text\/html|application\/xhtml\+xml)/i.test(item.getMimeType() || '') && !/attachment/i.test(disp) && !item.getURL().startsWith('blob:')) {
      fromWc.__leftDown = 0;
      e.preventDefault();
      if (useTab(from)) openGlance(item.getURL(), from.glance ? null : from);
      return;
    }
    if (!(from && useTab(from)) && lastFocused) useWin(lastFocused);
    const dctx = cur;
    // Files that can carry malware (programs, scripts, archives, macro documents) must follow a
    // click or key press in the page (a few per click): drive-by downloads, started by a page or
    // an ad on its own, are how malware lands. Such a download is held (paused, not discarded,
    // since a file the page made itself can't be fetched again) until you choose Download anyway.
    // Other files (documents, data, pictures, video) download as usual.
    const pageUrl = fromWc && !fromWc.isDestroyed() ? fromWc.getURL() : '';
    const fromWeb = /^(https?|file):/i.test(pageUrl);
    const name = item.getFilename();
    const viaDrift = fromWc && fromWc.__driftDl && Date.now() - fromWc.__driftDl < 10000;
    let hold = false;
    if (fromWeb && !viaDrift && (RISKY_EXT.test(name) || ARCHIVE_EXT.test(name))) {
      const clicked = fromWc.__act && Date.now() - fromWc.__act < 5000 && (fromWc.__dlLeft || 0) > 0;
      if (clicked) fromWc.__dlLeft--; else hold = true;
    }
    // Program and script files can take over a PC: ask before keeping one (unless you just
    // chose Download anyway for it).
    const risky = RISKY_EXT.test(name) && !hold;
    const dir = downloadFolderFor(item.getFilename());
    const ext = path.extname(item.getFilename());
    const base = path.basename(item.getFilename(), ext);
    // A free name: not on disk, and not taken by another download still in progress.
    const taken = (p) => fs.existsSync(p) || downloads.some(x => x.state === 'progressing' && x.path === p) || dlReserved.has(p);
    let target = path.join(dir, item.getFilename()); let n = 1;
    while (taken(target)) target = path.join(dir, `${base} (${n++})${ext}`);
    item.setSavePath(target);
    dlReserved.add(target);
    item.once('done', () => dlReserved.delete(target));
    const register = () => {
      const d = { id: Date.now() + Math.random(), name: path.basename(target), path: target, url: item.getURL(),
        received: 0, total: item.getTotalBytes(), state: 'progressing', seen: false, wid: dctx ? dctx.id : 0, item,
        started: Date.now(), speed: 0, private: !!ses.__private };
      downloads.unshift(d);
      if (downloads.length > 60) downloads.pop();
      let lastPush = 0, lastBytes = 0, lastAt = Date.now();
      item.on('updated', (_ev, state) => {
        d.received = item.getReceivedBytes(); d.total = item.getTotalBytes(); d.state = state === 'interrupted' ? 'interrupted' : 'progressing';
        // Speed, smoothed over the last few seconds (for "3.2 MB/s · 9 s left").
        const now = Date.now(), dt = now - lastAt;
        if (dt >= 500) { const inst = (d.received - lastBytes) * 1000 / dt; d.speed = d.speed ? d.speed * 0.6 + inst * 0.4 : inst; lastBytes = d.received; lastAt = now; }
        if (now - lastPush > 250) { lastPush = now; push(); }   // progress updates at most 4×/s
      });
      isle.track(d, item);
      item.once('done', (_ev, state) => {
        d.state = state; d.received = item.getReceivedBytes(); d.finished = Date.now(); d.speed = 0; delete d.item; push(); saveDownloads();
        const c = windows.includes(dctx) ? dctx : (lastFocused || windows[0]);
        if (c && c.ui && !c.ui.webContents.isDestroyed()) c.ui.webContents.send('download-done', { id: d.id, name: d.name, state });
      });
      push();
    };
    if (hold) {
      item.pause();
      console.log(`[downloads] held (no click) from ${hostOf(pageUrl)}: ${name}`);
      const token = Date.now() + Math.random();
      const expire = setTimeout(() => { if (blockedDownloads.delete(token)) { try { item.cancel(); } catch {} } }, 180000);
      blockedDownloads.set(token, { item, register, expire });
      if (ui && !ui.webContents.isDestroyed()) ui.webContents.send('toast', { text: `Held a download ${hostOf(pageUrl)} started on its own: ${name}`, icon: 'shield', action: { dlAllow: token }, ms: 12000 });
      return;
    }
    if (risky) {
      item.pause();
      const host = hostOf(pageUrl) || hostOf(item.getURL()) || 'a site';
      askBox(win, { type: 'warning', buttons: ['Discard', 'Keep'], defaultId: 0, cancelId: 0, noLink: true,
        looks: ['risky', 'primary'],   // Keep is the bright one; Enter and Esc still discard
        title: 'Keep this file?', message: `${name} can change your computer`,
        detail: `It's a program or script file from ${host}. Files like this can install malware. Keep it only if you trust ${host} and meant to download it.` })
        .then(r => { if (r.response === 1) { try { item.resume(); } catch {} } else discard(); })
        .catch(discard);
      // A small file can finish arriving before you answer (pausing doesn't stop data already
      // received), so Discard deletes it then instead of leaving it in Downloads.
      function discard() {
        let done = false; try { done = item.getState() === 'completed'; } catch {}
        if (!done) { try { item.cancel(); } catch {} return; }
        fs.promises.unlink(target).catch(() => {});
        setImmediate(() => { const d = downloads.find(x => x.path === target); if (d) { d.state = 'cancelled'; push(); saveDownloads(); } });
      }
    }
    register();
  });
}

// ---------------------------------------------------------------------------
// drift:// internal pages
// ---------------------------------------------------------------------------

let driftHandler = null;   // drift:// pages (private windows' session gets it too)
function setupProtocol() {
  let newtabHtml = null;
  driftHandler = async (req, from = {}) => {
    const u = new URL(req.url);
    // Remove a tile from the new tab page. Needs a custom header, so other sites can't send it
    // (cross-origin requests with custom headers need permission they don't get).
    if (u.hostname === 'newtab' && u.pathname === '/hide') {
      if (req.method !== 'POST' || req.headers.get('x-drift-newtab') !== '1') return new Response('', { status: 403 });
      const host = String(u.searchParams.get('host') || '').slice(0, 253);
      if (host && !settings.hiddenSites.includes(host)) { settings.hiddenSites.push(host); saveSettings(); }
      return new Response(JSON.stringify(topSites()), { headers: { 'content-type': 'application/json' } });
    }
    // The new tab page: Alt+click on a tile (Glance) and a pointer resting on one (connect early).
    // Sent from the new tab page showing in the window in front.
    if (u.hostname === 'newtab' && (u.pathname === '/glance' || u.pathname === '/warm')) {
      if (req.method !== 'POST' || req.headers.get('x-drift-newtab') !== '1') return new Response('', { status: 403 });
      const target = String(u.searchParams.get('url') || '');
      if (/^https?:\/\//i.test(target)) {
        if (u.pathname === '/warm') warmOrigin(target);
        else {
          const c = lastFocused || windows[0];
          if (c) { useWin(c); const t = activeTab(); if (t && t.url.startsWith(NEWTAB)) openGlance(target, t); }
        }
      }
      return new Response(null, { status: 204 });
    }
    // The AI panel (drift://ai, shown in the side panel): talks to Ollama on your PC. Its calls
    // need the page's own header, so other sites can't use them to reach Ollama or read pages.
    if (u.hostname === 'ai' && u.pathname !== '/') {
      if (req.headers.get('x-drift-ai') !== '1') return new Response('', { status: 403 });
      return aiRequest(u, req);
    }
    if (u.hostname === 'ai') {
      let html = await fs.promises.readFile(path.join(PAGES_DIR, 'ai.html'), 'utf8');
      const data = { accent: accentColor(), dark: isDark(), model: settings.aiModel, task: u.searchParams.get('task') || '', text: (u.searchParams.get('text') || '').slice(0, 8000), private: !!from.private };
      html = html.replace('/*__DATA__*/null', () => JSON.stringify(data).replace(/</g, '\\u003c'));
      return new Response(themed(html), { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } });
    }
    // History (Ctrl+H): your searches and the sites you visited. Changes need the page's own
    // header, so other pages can't send them.
    if (u.hostname === 'history' && u.pathname === '/delete') {
      if (req.method !== 'POST' || req.headers.get('x-drift-history') !== '1') return new Response('', { status: 403 });
      let b = {}; try { b = JSON.parse(await req.text()); } catch {}
      if (b.all === 'searches') searches = [];
      if (b.all === 'sites') { history.clear(); if (pageText) pageText.clear(); }
      if (Array.isArray(b.searches)) { const del = new Set(b.searches.map(Number)); searches = searches.filter(x => !del.has(x.t)); }
      const gone = [];
      if (Array.isArray(b.sites)) for (const url of b.sites) { history.delete(String(url)); gone.push(String(url)); }
      if (Array.isArray(b.hosts)) { const hs = new Set(b.hosts.map(String)); for (const k of [...history.keys()]) if (hs.has(hostOf(k))) { history.delete(k); gone.push(k); } }
      if (gone.length && pageText) pageText.remove(gone);
      histVer++; topCache = null; saveSearches(); saveHistory();
      return new Response(null, { status: 204 });
    }
    // Find pages by the words that were on them (only this PC's copy; see pagetext.js).
    if (u.hostname === 'history' && u.pathname === '/find') {
      if (req.headers.get('x-drift-history') !== '1') return new Response('', { status: 403 });
      const q = String(u.searchParams.get('q') || '').slice(0, 200);
      let hits = [];
      try { hits = settings.pageWords && pageText ? (await pageText.search(q, 300)).filter(h => history.has(h.url)) : []; } catch (e) { console.error('pagetext search', e.message); }
      return new Response(JSON.stringify(hits), { headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
    }
    if (u.hostname === 'history') {
      let html = await fs.promises.readFile(path.join(PAGES_DIR, 'history.html'), 'utf8');
      const sites = [...history.values()].sort((a, b) => b.last - a.last).slice(0, 4000).map(h => ({ url: h.url, title: h.title || '', last: h.last, visits: h.visits }));
      const data = { searches, sites, accent: accentColor(), dark: isDark(), motion: settings.motion !== false, tab: u.searchParams.get('tab') || 'searches', words: !!settings.pageWords };
      const json = JSON.stringify(data).replace(/</g, '\\u003c');
      html = html.replace('/*__DATA__*/null', () => json);   // (a function: "$&" in a search mustn't be a pattern)
      return new Response(themed(html), { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } });
    }
    if (u.hostname === 'reader') {
      let html = await fs.promises.readFile(path.join(PAGES_DIR, 'reader.html'), 'utf8');
      const nonce = require('crypto').randomBytes(12).toString('base64');
      const art = readerStore.get(String(u.searchParams.get('a') || '')) || null;
      const orig = String(u.searchParams.get('u') || '');
      const data = { article: art, url: /^https?:\/\//i.test(orig) ? orig : '', accent: accentColor(), dark: isDark(), motion: settings.motion !== false };
      html = html.split('__NONCE__').join(nonce).replace('/*__DATA__*/null', () => JSON.stringify(data).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029'));
      return new Response(html, { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } });
    }
    if (u.hostname === 'whatsnew') {
      let html = await fs.promises.readFile(path.join(PAGES_DIR, 'whatsnew.html'), 'utf8');
      const data = { entries: require('./changelog'), current: app.getVersion(), from: (u.searchParams.get('from') || '').replace(/[^\d.]/g, ''), accent: accentColor(), dark: isDark(), motion: settings.motion !== false };
      html = html.replace('/*__DATA__*/null', JSON.stringify(data).replace(/</g, '\\u003c'));
      return new Response(themed(html), { headers: { 'content-type': 'text/html; charset=utf-8' } });
    }
    if (u.hostname === 'newtab') {
      let html = newtabHtml || (newtabHtml = fs.readFileSync(path.join(PAGES_DIR, 'newtab.html'), 'utf8'));
      const data = {
        // A private window's new tab page shows none of your sites (they come from your history).
        sites: from.private ? [] : topSites(), private: !!from.private, accent: accentColor(), dark: isDark(),
        engine: SEARCH_ENGINES[settings.searchEngine].name,
        searchUrl: SEARCH_ENGINES[settings.searchEngine].url,
        blocked: blockedTotal,
        wallpaper: settings.wallpaperNewTab ? wallpaperCss() : '',
        wallpaperDim: settings.wallpaperDim, wallpaperBlur: settings.wallpaperBlur,
        motion: settings.motion !== false,
      };
      html = html.replace('/*__DATA__*/null', JSON.stringify(data).replace(/</g, '\\u003c'));
      return new Response(themed(html), { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } });
    }
    // The sidebar UI is served from drift://ui/ rather than file:// so that
    // extension content scripts (which can match file:// URLs) never run inside it.
    if (u.hostname === 'wallpaper') {
      const name = path.basename(decodeURIComponent(u.pathname));
      const fp = path.join(wallpaperDir(), name);
      let body; try { body = await fs.promises.readFile(fp); } catch { body = null; }
      if (!name || !body) return new Response('Not found', { status: 404 });
      const types = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.gif': 'image/gif', '.avif': 'image/avif', '.bmp': 'image/bmp' };
      return new Response(body, { headers: { 'content-type': types[path.extname(fp).toLowerCase()] || 'application/octet-stream', 'cache-control': 'max-age=31536000' } });
    }
    if (u.hostname === 'ui') {
      const name = path.basename(decodeURIComponent(u.pathname)) || 'index.html';
      const fp = path.join(UI_DIR, name);
      const types = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript' };
      const type = types[path.extname(fp)];
      if (!type || name === 'preload.js' || name === 'preload.src.js' || name === 'toast-preload.js') return new Response('Not found', { status: 404 });
      let body; try { body = await fs.promises.readFile(fp); } catch { return new Response('Not found', { status: 404 }); }
      return new Response(body, { headers: { 'content-type': type + '; charset=utf-8' } });
    }
    return new Response('Not found', { status: 404 });
  };
  protocol.handle('drift', driftHandler);
}

// ---------------------------------------------------------------------------
// Element zapper: hide parts of a site for good (settings.zaps, per site).
// ---------------------------------------------------------------------------
const zapperCode = require('./zapper.js');
const siteTweaks = require('./tweaks.js');
const zapHost = (url) => { try { return new URL(url).hostname.replace(/^www\./, '').toLowerCase(); } catch { return ''; } };
// Page scrollbars in Drift's style: a slim rounded bar that takes the theme's accent when you
// grab it. Sites that style their own scrollbars keep theirs.
const sbPages = new Set();
function scrollbarCss() {
  const m = settings.scrollbars;
  if (m === 'system') return '';
  if (m === 'hidden') return '::-webkit-scrollbar{display:none!important}';
  const a = /^#[0-9a-f]{6}$/i.test(accentColor() || '') ? accentColor() : PALETTES.default.accent;
  return '::-webkit-scrollbar{width:12px;height:12px;background:transparent}' +
    '::-webkit-scrollbar-track,::-webkit-scrollbar-corner{background:transparent}' +
    '::-webkit-scrollbar-button{display:none}' +
    '::-webkit-scrollbar-thumb{background-color:rgba(128,128,128,.42);background-clip:padding-box;border:4px solid transparent;border-radius:8px}' +
    `::-webkit-scrollbar-thumb:hover{background-color:${a}b3;border-width:3px}` +
    `::-webkit-scrollbar-thumb:active{background-color:${a};border-width:3px}`;
}
function applyScrollbars(wc, again) {
  if (!wc || wc.isDestroyed()) return;
  if (!sbPages.has(wc)) { sbPages.add(wc); wc.once('destroyed', () => sbPages.delete(wc)); }
  const old = wc.__sbKey; wc.__sbKey = null;
  if (again && old) wc.removeInsertedCSS(old).catch(() => {});
  const css = scrollbarCss(); if (!css) return;
  // Author level (not user): Electron can only take back author-level styles, and the page's own
  // scrollbar rules still come after ours, so sites that style theirs keep them.
  wc.insertCSS(css).then((k) => { if (!wc.isDestroyed()) wc.__sbKey = k; }).catch(() => {});
}
function refreshScrollbars() { for (const wc of sbPages) applyScrollbars(wc, true); }
function zapCss(list) { return list.map(sel => `${sel}{display:none!important}`).join('\n'); }
function applyZaps(wc) {
  try {
    const list = settings.zaps[zapHost(wc.getURL())];
    wc.__zapApplied = new Set(list || []);   // what this page load hides (Undo reloads only pages that hide it)
    if (list && list.length) wc.insertCSS(zapCss(list), { cssOrigin: 'user' }).catch(() => {});
  } catch {}
}
// Start picking on the tab's page (at the right-clicked point, if any).
async function startZap(tab, at) {
  if (!tab || !tab.view || !/^https?:/i.test(tab.url)) return;
  const wc = tab.view.webContents, host = zapHost(tab.url);
  focusPage();
  let sels = null;
  try { sels = await wc.executeJavaScriptInIsolatedWorld(1999, [{ code: zapperCode(at) }], true); } catch {}
  if (!Array.isArray(sels) || !sels.length || !host) return;
  sels = sels.filter(x => typeof x === 'string' && x.length < 600);
  if (!sels.length) return;
  try { wc.insertCSS(zapCss(sels), { cssOrigin: 'user' }); for (const x of sels) (wc.__zapApplied || (wc.__zapApplied = new Set())).add(x); } catch {}
  if (isPrivateTab(tab)) return;   // private windows: hidden for this visit only
  settings.zaps[host] = [...new Set([...(settings.zaps[host] || []), ...sels])].slice(-200);
  saveSettings();
  if (ui && !ui.webContents.isDestroyed()) ui.webContents.send('toast', { text: `${sels.length === 1 ? 'It stays' : 'They stay'} hidden on ${host}`, icon: 'eyeoff', ms: 6000, action: { zapUndo: { host, sels } } });
}
// Site tweaks (tweaks.js): style tweaks are added here and can be taken back without a reload;
// the ones with code ask for their switches from the page (see 'drift-tweaks' below).
function applyTweakCss(wc) {
  if (!wc || wc.isDestroyed()) return;
  let url = ''; try { url = wc.getURL(); } catch {}
  const site = siteTweaks.siteOf(url);
  wc.__tweakKeys = new Map();
  if (!site) return;
  for (const t of siteTweaks.TWEAKS) {
    if (t.site !== site.id || !t.css || !siteTweaks.isOn(settings.tweaks, t.id)) continue;
    wc.insertCSS(t.css).then((k) => { if (!wc.isDestroyed() && wc.__tweakKeys) wc.__tweakKeys.set(t.id, k); }).catch(() => {});
  }
}
function setTweak(id, on) {
  const t = siteTweaks.TWEAKS.find(x => x.id === id); if (!t || typeof on !== 'boolean') return;
  if (on === t.on) delete settings.tweaks[id]; else settings.tweaks[id] = on;
  saveSettings();
  for (const tab of allTabs()) {
    if (!tab.view) continue;
    const wc = tab.view.webContents, site = siteTweaks.siteOf(tab.url);
    if (!site || site.id !== t.site || wc.isDestroyed()) continue;
    if (t.css) {
      const keys = wc.__tweakKeys || (wc.__tweakKeys = new Map());
      if (on && !keys.has(t.id)) wc.insertCSS(t.css).then((k) => { if (!wc.isDestroyed()) keys.set(t.id, k); }).catch(() => {});
      if (!on && keys.has(t.id)) { wc.removeInsertedCSS(keys.get(t.id)).catch(() => {}); keys.delete(t.id); }
    } else wc.send('drift-tweaks', tweaksOnFor(tab.url));
  }
  push();
}
const tweaksOnFor = (url) => { const s = siteTweaks.siteOf(url); return s ? siteTweaks.TWEAKS.filter(t => t.site === s.id && !t.css && siteTweaks.isOn(settings.tweaks, t.id)).map(t => t.id) : []; };
// SponsorBlock: asked by the first 4 characters of the video id's SHA-256, so the server never
// learns which video you're watching. Results are kept for the session.
const sbCache = new Map();
async function sponsorSegments(vid) {
  if (sbCache.has(vid)) return sbCache.get(vid);
  const prefix = require('crypto').createHash('sha256').update(vid).digest('hex').slice(0, 4);
  let segs = [];
  try {
    const r = await net.fetch(`https://sponsor.ajay.app/api/skipSegments/${prefix}?categories=${encodeURIComponent(JSON.stringify(['sponsor', 'selfpromo']))}`, { headers: { accept: 'application/json' } });
    if (r.ok) {
      const list = await r.json();
      const hit = Array.isArray(list) && list.find(x => x && x.videoID === vid);
      if (hit && Array.isArray(hit.segments)) segs = hit.segments.filter(x => x && Array.isArray(x.segment) && x.segment.length === 2 && x.actionType !== 'mute' && x.actionType !== 'full')
        .map(x => [Number(x.segment[0]), Number(x.segment[1]), String(x.category || 'sponsor')]).filter(x => isFinite(x[0]) && x[1] > x[0] + 0.5).slice(0, 20);
    } else if (r.status !== 404) return [];   // try again next time
  } catch { return []; }
  sbCache.set(vid, segs); if (sbCache.size > 100) sbCache.delete(sbCache.keys().next().value);
  return segs;
}

// Brings back everything you hid on this tab's site (pages of that site reload).
function showHidden(tab) {
  const host = zapHost(tab.url), n = (settings.zaps[host] || []).length;
  if (!host || !n) return;
  delete settings.zaps[host]; saveSettings();
  for (const t of allTabs()) if (t.view && zapHost(t.url) === host) t.view.webContents.reload();
  const c = ctxOfTab(tab), u = c && c.ui;
  if (u && !u.webContents.isDestroyed()) u.webContents.send('toast', { text: `${n === 1 ? 'The hidden item is' : `All ${n} hidden items are`} back on ${host}`, icon: 'eye', ms: 5000 });
}
// "Hide this item": hides what was right-clicked at once and keeps it hidden on this site. Its
// style is added so that Undo can take it back without reloading the page.
async function hideAt(tab, at) {
  if (!tab || !tab.view || !/^https?:/i.test(tab.url)) return;
  const wc = tab.view.webContents, host = zapHost(tab.url);
  const say = (o) => { const c = ctxOfTab(tab); const u = c && c.ui; if (u && !u.webContents.isDestroyed()) u.webContents.send('toast', o); };
  const run = (code) => wc.executeJavaScriptInIsolatedWorld(1999, [{ code }], true);
  let r = null;
  try {
    if (settings.motion === false) r = await run(zapperCode.hideStill(at));
    else {
      // Turns to dust (Safari style): find it, take a picture of that spot, then hide it and
      // play the picture as drifting dust. Falls back to hiding it plainly.
      r = await run(zapperCode.hideMeasure(at));
      if (r && r.sel) {
        let img = null;
        if (r.rect) { const z = wc.getZoomFactor(), R = r.rect; try { img = await wc.capturePage({ x: Math.floor(R.x * z), y: Math.floor(R.y * z), width: Math.max(1, Math.ceil(R.w * z)), height: Math.max(1, Math.ceil(R.h * z)) }); } catch {} }
        if (img && !img.isEmpty() && !wc.isDestroyed()) run(zapperCode.dust(img.toDataURL(), r.rect)).catch(() => {});
        else await run(zapperCode.hideStill(at)).catch(() => {});
      }
    }
  } catch {}
  if (r && r.big) return say({ text: 'That would hide most of the page. Try Hide distracting items… to pick a smaller part.', icon: 'eyeoff', ms: 6000 });
  const sel = r && typeof r.sel === 'string' && r.sel.length < 600 ? r.sel : null;
  if (!sel || !host || wc.isDestroyed()) return;
  wc.insertCSS(zapCss([sel])).then((k) => { if (wc.isDestroyed()) return; (wc.__zapKeys || (wc.__zapKeys = new Map())).set(sel, k); }).catch(() => {});
  if (isPrivateTab(tab)) return say({ text: 'Hidden for this visit', icon: 'eyeoff', ms: 5000 });
  settings.zaps[host] = [...new Set([...(settings.zaps[host] || []), sel])].slice(-200);
  saveSettings();
  say({ text: `Hidden on ${host}`, icon: 'eyeoff', ms: 6000, action: { zapUndo: { host, sels: [sel] } } });
}

// ---------------------------------------------------------------------------
// AI panel back end: Ollama (http://127.0.0.1:11434 by default) and the page you're reading.
// ---------------------------------------------------------------------------
function aiBase() {
  const u = String(settings.aiUrl || '').trim().replace(/\/+$/, '');
  return /^https?:\/\/[^\s/]+(:\d+)?$/i.test(u) ? u : 'http://127.0.0.1:11434';
}
const AI_JSON = { 'content-type': 'application/json', 'cache-control': 'no-store' };
// The text of the page in front (the window you used last), for "summarize" and questions.
async function aiPageText() {
  const c = lastFocused && windows.includes(lastFocused) ? lastFocused : windows[0]; if (!c) return null;
  useWin(c);
  const t = activeTab(); if (!t || !t.view || isInternal(t.url)) return { title: t ? t.title : '', url: t ? t.url : '', text: '', none: true };
  try {
    const r = await t.view.webContents.executeJavaScript(`(() => {
      const pick = document.querySelector('article, main, [role=main]');
      const root = pick && pick.innerText.trim().length > 600 ? pick : document.body;
      const text = (root ? root.innerText : '').replace(/[ \\t]+/g, ' ').replace(/\\n\\s*\\n+/g, '\\n\\n').trim();
      return { title: document.title, url: location.href, text: text.slice(0, 40000), selection: String(getSelection() || '').slice(0, 8000) };
    })()`, false);
    return r;
  } catch { return { title: t.title, url: t.url, text: '', none: true }; }
}
async function aiRequest(u, req) {
  const base = aiBase();
  if (u.pathname === '/models') {
    try {
      const ctl = new AbortController(); const to = setTimeout(() => ctl.abort(), 4000);
      const r = await net.fetch(base + '/api/tags', { signal: ctl.signal }); clearTimeout(to);
      const j = await r.json();
      const models = (j.models || []).map(m => ({ name: m.name, size: m.size || 0, params: (m.details && m.details.parameter_size) || '' }));
      return new Response(JSON.stringify({ ok: true, models, model: settings.aiModel, url: base }), { headers: AI_JSON });
    } catch { return new Response(JSON.stringify({ ok: false, url: base }), { headers: AI_JSON }); }
  }
  if (u.pathname === '/page') return new Response(JSON.stringify(await aiPageText() || {}), { headers: AI_JSON });
  if (u.pathname === '/model' && req.method === 'POST') {
    let b = {}; try { b = JSON.parse(await req.text()); } catch {}
    if (typeof b.model === 'string') { settings.aiModel = b.model.slice(0, 200); saveSettings(); }
    return new Response(null, { status: 204 });
  }
  if (u.pathname === '/chat' && req.method === 'POST') {
    let b = {}; try { b = JSON.parse(await req.text()); } catch {}
    const messages = (Array.isArray(b.messages) ? b.messages : []).slice(-40)
      .filter(m => m && ['system', 'user', 'assistant'].includes(m.role) && typeof m.content === 'string')
      .map(m => ({ role: m.role, content: m.content.slice(0, 60000) }));
    const model = String(b.model || settings.aiModel || '').slice(0, 200);
    if (!model || !messages.length) return new Response(JSON.stringify({ error: 'no model' }), { status: 400, headers: AI_JSON });
    const ctl = new AbortController();
    let up;
    try {
      up = await net.fetch(base + '/api/chat', { method: 'POST', headers: { 'content-type': 'application/json' }, signal: ctl.signal,
        body: JSON.stringify({ model, messages, stream: true, options: { num_ctx: 16384 } }) });
    } catch { return new Response(JSON.stringify({ error: 'offline' }), { status: 502, headers: AI_JSON }); }
    if (!up.ok || !up.body) { let t = ''; try { t = await up.text(); } catch {} return new Response(JSON.stringify({ error: t.slice(0, 300) || ('HTTP ' + up.status) }), { status: 502, headers: AI_JSON }); }
    // Passed straight through as it's written (one JSON line per piece); stopping in the
    // panel cancels the request to Ollama too.
    return new Response(up.body, { headers: { 'content-type': 'application/x-ndjson', 'cache-control': 'no-store' } });
  }
  return new Response('Not found', { status: 404 });
}
// ---------------------------------------------------------------------------
// Translate page: the page's text goes to Ollama in batches and comes back in place.
// ---------------------------------------------------------------------------
const trCode = require('./translator.js');
const trRunning = new Set();   // webContents ids being translated
function uiToast(text, icon = 'sparkle', ms = 5000) { if (ui && !ui.webContents.isDestroyed()) ui.webContents.send('toast', { text, icon, ms }); }
async function trModel(base) {
  try {
    const ctl = new AbortController(); const to = setTimeout(() => ctl.abort(), 4000);
    const r = await net.fetch(base + '/api/tags', { signal: ctl.signal }); clearTimeout(to);
    const names = ((await r.json()).models || []).map(m => m.name);
    if (!names.length) return { none: true };
    return { model: names.includes(settings.aiModel) ? settings.aiModel : names[0] };
  } catch { return { offline: true }; }
}
async function trBatch(base, model, lang, items) {
  const lines = items.map((x, n) => `[[${n + 1}]] ${x.t.replace(/\s+/g, ' ')}`).join('\n');
  const messages = [
    { role: 'system', content: `You translate web page text into ${lang}. Each line starts with a marker like [[3]]. Reply with every line translated into ${lang}, keeping each marker at the start of its line and the same number of lines. Keep names, numbers, links and code as they are. If a line is already in ${lang}, repeat it unchanged. Reply with the lines only, nothing else.` },
    { role: 'user', content: lines },
  ];
  const ask = async (think) => {
    const body = { model, messages, stream: false, keep_alive: '10m', options: { temperature: 0.2, num_ctx: 8192 } };
    if (think === false) body.think = false;
    const r = await net.fetch(base + '/api/chat', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    if (!r.ok) { const e = new Error('HTTP ' + r.status); e.status = r.status; throw e; }
    return ((await r.json()).message || {}).content || '';
  };
  let out;
  try { out = await ask(false); } catch (e) { if (e.status === 400) out = await ask(); else throw e; }   // models without "think"
  out = out.replace(/<think>[\s\S]*?<\/think>/g, '');
  const map = {};
  const re = /\[\[(\d+)\]\][ \t]*([^\n]*(?:\n(?!\s*\[\[\d+\]\])[^\n]*)*)/g;
  for (let m; (m = re.exec(out));) {
    const x = items[+m[1] - 1], t = m[2].trim();
    if (x && t) map[x.i] = t;
  }
  return map;
}
async function translatePage(tab) {
  if (!tab || !tab.view || !/^https?:/i.test(tab.url)) return;
  const wc = tab.view.webContents;
  if (trRunning.has(wc.id)) return;
  const base = aiBase(), lang = String(settings.translateTo || 'English').trim().slice(0, 40) || 'English';
  const m = await trModel(base);
  if (m.offline) return uiToast("Ollama isn't running. Start it, then try again", 'sparkle', 6000);
  if (m.none) return uiToast('Ollama has no models yet. Pull one first (e.g. "ollama pull qwen3")', 'sparkle', 7000);
  let items;
  try { items = await wc.executeJavaScriptInIsolatedWorld(1998, [{ code: trCode.collect({ lang: lang.replace(/[<>&"]/g, ''), accent: accentColor(), motion: settings.motion !== false }) }]); } catch { return; }
  if (!Array.isArray(items) || !items.length) return uiToast('No text to translate on this page');
  trRunning.add(wc.id);
  const run = (code) => wc.isDestroyed() ? Promise.resolve(false) : wc.executeJavaScriptInIsolatedWorld(1998, [{ code }]).catch(() => false);
  const startUrl = wc.getURL();
  let failed = 0, sent = 0;
  try {
    for (let k = 0; k < items.length;) {
      const batch = []; let chars = 0;
      while (k < items.length && batch.length < 40 && (chars < 1800 || !batch.length)) { batch.push(items[k]); chars += items[k].t.length; k++; }
      if (wc.isDestroyed() || wc.getURL() !== startUrl) return;
      const st = await run(trCode.state()); if (!st || st.stopped) return;
      let map = {};
      try { map = await trBatch(base, m.model, lang, batch); } catch { failed++; if (!sent && failed) break; continue; }
      sent++;
      const go = await run(trCode.apply(map)); if (!go) return;
    }
    if (!sent) { await run(trCode.finish(`Couldn't translate <small>· is ${m.model.replace(/[<>&]/g, '')} working?</small>`)); return; }
    await run(trCode.finish(`Translated to ${lang.replace(/[<>&"]/g, '')} <small>· ${m.model.replace(/[<>&]/g, '')}</small>`));
  } finally { trRunning.delete(wc.id); }
}
// ---------------------------------------------------------------------------
// Reader view, screenshots, QR codes (each loads its code only when used).
// ---------------------------------------------------------------------------
const readerStore = new Map();   // token -> article (the last few, so Back/Forward still work)
async function openReader(tab) {
  if (!tab || !tab.view) return;
  const wc = tab.view.webContents;
  if (tab.url.startsWith('drift://reader/')) { if (wc.navigationHistory.canGoBack()) wc.navigationHistory.goBack(); return; }
  if (!/^https?:/i.test(tab.url)) return;
  let art = null;
  try { art = await wc.executeJavaScriptInIsolatedWorld(1997, [{ code: require('./reader.js').code() }]); } catch (e) { console.error('[reader]', e.message); }
  if (!art || !art.html || (art.words || 0) < 80) return uiToast("Reader view didn't find an article on this page", 'reader', 4000);
  const token = require('crypto').randomBytes(9).toString('hex');
  readerStore.set(token, art);
  while (readerStore.size > 20) readerStore.delete(readerStore.keys().next().value);
  wc.loadURL(`drift://reader/?a=${token}&u=${encodeURIComponent(art.url)}`).catch(() => {});
}
const shots = new Map();   // toast token -> saved file
async function takeScreenshot(tab, whole) {
  if (!tab || !tab.view) return;
  const wc = tab.view.webContents;
  let img = null, cut = false;
  try {
    if (!whole) img = await wc.capturePage();
    else {
      const dbg = wc.debugger; let mine = false;
      if (!dbg.isAttached()) { dbg.attach('1.3'); mine = true; }
      try {
        const m = await dbg.sendCommand('Page.getLayoutMetrics');
        const cs = m.cssContentSize || m.contentSize, vp = m.cssLayoutViewport || m.layoutViewport;
        const w = Math.max(1, Math.ceil(Math.max(cs.width, vp.clientWidth || 0))), full = Math.ceil(cs.height);
        const h = Math.max(1, Math.min(full, 15000)); cut = full > 15000;
        const r = await dbg.sendCommand('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true, fromSurface: true, clip: { x: 0, y: 0, width: w, height: h, scale: 1 } });
        img = nativeImage.createFromBuffer(Buffer.from(r.data, 'base64'));
      } finally { if (mine) try { dbg.detach(); } catch {} }
    }
  } catch (e) { console.error('[screenshot]', e.message); }
  if (!img || img.isEmpty()) return uiToast("Couldn't take a screenshot of this page", 'camera', 4000);
  if (settings.motion !== false) flashShot(wc, img);
  try { await clipboard.writeImage(img); } catch {}
  const d = new Date(), pad = (n) => String(n).padStart(2, '0');
  const name = `${(hostOf(tab.url) || 'Drift').replace(/[^\w.-]/g, '_')} ${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}.${pad(d.getMinutes())}.${pad(d.getSeconds())}.png`;
  const dir = path.join(app.getPath('pictures'), 'Drift Screenshots');
  let saved = '';
  try {
    await fs.promises.mkdir(dir, { recursive: true });
    saved = path.join(dir, name);
    for (let n = 2; fs.existsSync(saved) && n < 100; n++) saved = path.join(dir, name.replace(/\.png$/, ` (${n}).png`));
    await fs.promises.writeFile(saved, img.toPNG());
  } catch (e) { saved = ''; console.error('[screenshot]', e.message); }
  const key = 's' + Date.now(); if (saved) shots.set(key, saved);
  while (shots.size > 20) shots.delete(shots.keys().next().value);
  if (ui && !ui.webContents.isDestroyed()) ui.webContents.send('toast', { text: `Screenshot copied${saved ? ' and saved to Pictures' : ''}${cut ? ' (first 15,000 pixels of the page)' : ''}`, icon: 'camera', ms: 4500, action: saved ? { shot: key } : null });
}
// After a screenshot is taken: a quick white flash over the page, then the shot shrinks into the
// bottom-right corner and slides away, so you can see it worked. Drawn in Drift's own script
// world and removed straight after; if the page's rules block the picture, only the flash shows.
function flashShot(wc, img) {
  let src = '';
  try { const sz = img.getSize(); src = img.resize({ width: Math.min(640, sz.width) }).toDataURL(); } catch {}
  const code = `(() => {
    const src = ${JSON.stringify(src)};
    const host = document.createElement('drift-shot');
    host.style.cssText = 'all:initial;position:fixed;inset:0;z-index:2147483647;pointer-events:none;';
    const root = host.attachShadow({ mode: 'closed' });
    root.innerHTML = '<style>.f{position:fixed;inset:0;background:#fff;opacity:0}.t{position:fixed;inset:0;width:100%;height:100%;object-fit:cover;border-radius:14px;box-shadow:0 12px 34px rgba(0,0,0,.45),0 0 0 4px #fff;opacity:0;transform-origin:100% 100%}</style><div class="f"></div>';
    document.documentElement.appendChild(host);
    const end = () => host.remove();
    setTimeout(end, 2600);
    root.querySelector('.f').animate([{ opacity: 0 }, { opacity: .8, offset: .15 }, { opacity: 0 }], { duration: 380, easing: 'ease-out' });
    if (!src) { setTimeout(end, 420); return; }
    const t = new Image(); t.className = 't';
    t.onload = () => { root.appendChild(t); t.animate([{ opacity: 1, transform: 'none' }, { opacity: 1, transform: 'translate(-24px,-24px) scale(.22)', offset: .3 }, { opacity: 1, transform: 'translate(-24px,-24px) scale(.22)', offset: .82 }, { opacity: 0, transform: 'translate(40px,-24px) scale(.22)' }], { duration: 1900, easing: 'cubic-bezier(.3,.8,.3,1)' }).finished.then(end, end); };
    t.onerror = () => setTimeout(end, 420);
    t.src = src;
  })()`;
  try { wc.executeJavaScriptInIsolatedWorld(1997, [{ code }]).catch(() => {}); } catch {}
}
function showQr(tab) {
  if (!tab || !/^https?:/i.test(tab.url) || !ui || ui.webContents.isDestroyed()) return;
  const qrcode = require('qrcode-generator');
  const q = qrcode(0, 'M'); q.addData(tab.url.slice(0, 1800)); q.make();
  ui.webContents.send('qr', { url: tab.url, title: tab.title || hostOf(tab.url), svg: q.createSvgTag({ cellSize: 6, margin: 4, scalable: true }) });
}

// ---------------------------------------------------------------------------
// Cast to a TV (Chromecast / Google TV): the video in a tab plays on the TV, Drift is the remote.
// ---------------------------------------------------------------------------
// Loaded the first time something is cast, not at start-up.
const castLib = new Proxy({}, { get: (_t, k) => require('./cast.js')[k] });
const castSt = { scanning: false, devices: [], scanned: false, s: null };   // s: the cast in progress
let castSession = null, castRelay = null, castPoll = 0;
function sendCast() {
  const s = castSt.s;
  const out = { scanning: castSt.scanning, scanned: castSt.scanned, devices: castSt.devices.map(d => ({ id: d.id, name: d.name, model: d.model, speaker: d.video === false })),
    s: s && { dev: s.dev.name, devId: s.dev.id, title: s.title, state: s.state, time: s.time, duration: s.duration, live: s.live, at: s.at, volume: s.volume, muted: s.muted, error: s.error, tabId: s.tabId } };
  for (const c of windows) try { if (c.ui && !c.ui.webContents.isDestroyed()) c.ui.webContents.send('cast', out); } catch {}
}
async function castScan() {
  if (castSt.scanning) return;
  castSt.scanning = true; sendCast();
  const add = (d) => { const i = castSt.devices.findIndex(x => x.id === d.id); if (i >= 0) castSt.devices[i] = d; else castSt.devices.push(d); sendCast(); };
  try { await castLib.discover(4500, add); } catch {}
  castSt.scanning = false; castSt.scanned = true; sendCast();
}
function openCast(tab) {
  if (tab) useTab(tab);
  if (ui && !ui.webContents.isDestroyed()) ui.webContents.send('cast-open');
  if (!castSt.scanning && (!castSt.devices.length || !castSt.s)) castScan();
}
// Fetch like the tab would: its user agent and its cookies for each site, plus the page as the
// referer (Chromium's own networking won't send a chosen referer, which video sites often check).
const fetchVia = (ses) => (u, o = {}) => castLib.httpGet(u, {
  method: o.method || 'GET',
  headers: { 'user-agent': ses.getUserAgent(), 'accept-language': 'en-US,en;q=0.9', ...(o.headers || {}) },
  perHop: async (url) => { const list = await ses.cookies.get({ url }); return list.length ? { cookie: list.map(c => `${c.name}=${c.value}`).join('; ') } : {}; },
});
// What to send to the TV from this tab: a plain video the page plays, or the stream it loaded.
async function castableOf(tab) {
  const wc = tab.view.webContents, ses = wc.session;
  if (/(^|\.)youtube\.com$|(^|\.)youtu\.be$/i.test(hostOf(tab.url))) {
    // YouTube plays in the TV's own YouTube app: just the video's id and where you are in it.
    let u; try { u = new URL(tab.url); } catch { u = null; }
    const videoId = u && (u.searchParams.get('v') || (/^\/(?:shorts|live|embed)\/([\w-]{11})/.exec(u.pathname) || [])[1] || (/youtu\.be$/i.test(u.hostname) ? u.pathname.slice(1, 12) : ''));
    if (!videoId || !/^[\w-]{11}$/.test(videoId)) return { error: 'Open a YouTube video first, then cast it' };
    let time = 0;
    try { time = await wc.executeJavaScript("(() => { const v = document.querySelector('video.html5-main-video, #movie_player video, video'); return v ? v.currentTime : 0; })()") || 0; } catch {}
    return { kind: 'youtube', videoId, listId: (u.searchParams.get('list') || '').slice(0, 80), time, title: (tab.title || '').replace(/ - YouTube$/, '').slice(0, 120) || 'YouTube', live: false };
  }
  let page = null; const seen = [];
  for (const f of wc.mainFrame.framesInSubtree) {
    try {
      // The frame's best video, and the stream playlists it has loaded (the browser's own list of
      // what each page fetched, so nothing has to watch the network).
      const r = await f.executeJavaScript(`(() => {
        const v = [...document.querySelectorAll('video')].map(v => ({ src: v.currentSrc || v.src || '', t: v.currentTime || 0, d: v.duration || 0, a: (v.clientWidth * v.clientHeight) || 0, p: !v.paused, poster: v.poster || '' })).sort((a, b) => (b.p - a.p) || (b.a - a.a))[0] || null;
        let res = []; try { res = performance.getEntriesByType('resource').map(e => e.name).filter(n => /^https?:/.test(n) && /\\.(m3u8|mpd)(\\?|$)/i.test(n)); } catch {}
        return { v, res };
      })()`);
      if (!r) continue;
      let origin = ''; try { origin = new URL(f.url).origin; } catch {}
      for (const u of r.res) {
        const i = seen.findIndex(x => x.url === u); if (i >= 0) seen.splice(i, 1);
        seen.push({ url: u, kind: /\.mpd(\?|$)/i.test(u) ? 'dash' : 'hls', referer: f.url, origin });
      }
      if (r.v && (!page || (r.v.p && !page.p) || r.v.a > page.a)) page = { ...r.v, frameUrl: f.url };
    } catch {}
  }
  const title = (tab.title || '').slice(0, 120) || hostOf(tab.url);
  const base = { title, poster: page && /^https?:/.test(page.poster) ? page.poster : '', time: page && isFinite(page.t) ? page.t : 0 };
  if (page && /^https?:/i.test(page.src) && !/\.m3u8|\.mpd/i.test(page.src)) {
    return { ...base, url: page.src, kind: 'file', live: !isFinite(page.d), referer: page.frameUrl || tab.url, origin: '' };
  }
  seen.reverse();   // newest first
  const hls = seen.filter(x => x.kind === 'hls'), dash = seen.find(x => x.kind === 'dash'), file = null;
  if (page && /^https?:/i.test(page.src) && /\.m3u8/i.test(page.src) && !hls.some(x => x.url === page.src)) hls.unshift({ url: page.src, referer: page.frameUrl || tab.url, origin: '' });
  if (hls.length) {
    // The "master" playlist (all the qualities) if it was loaded, else the newest one.
    const fetch1 = fetchVia(ses);   // (the page's own referer and origin, as its player sent them)
    let pick = null, text = '';
    for (const c of hls.slice(0, 5)) {
      try {
        const r = await fetch1(c.url, { headers: { referer: c.referer || tab.url, ...(c.origin ? { origin: c.origin } : {}) } });
        const t = await r.text(); if (!/^\s*#EXTM3U/.test(t)) continue;
        if (/#EXT-X-STREAM-INF/.test(t)) { pick = { ...c, finalUrl: r.url || c.url }; text = t; break; }
        if (!pick) { pick = { ...c, finalUrl: r.url || c.url }; text = t; }
      } catch {}
    }
    if (pick) {
      if (/METHOD=SAMPLE-AES|com\.widevine|streamingkeydelivery|com\.microsoft\.playready/i.test(text)) return { error: "This video is copy-protected, so it can only play on this PC" };
      let mediaText = text;
      if (/#EXT-X-STREAM-INF/.test(text)) {
        const first = text.split(/\r?\n/).find(l => l.trim() && !l.startsWith('#'));
        try { const r = await fetch1(new URL(first.trim(), pick.finalUrl).href, { headers: { referer: pick.referer || tab.url } }); mediaText = await r.text(); } catch {}
        if (/METHOD=SAMPLE-AES|com\.widevine|streamingkeydelivery/i.test(mediaText)) return { error: "This video is copy-protected, so it can only play on this PC" };
      }
      const fmp4 = /#EXT-X-MAP|\.(m4s|mp4|cmfv)(\?|$)/im.test(mediaText);
      return { ...base, url: pick.url, kind: 'hls', live: !/#EXT-X-ENDLIST/.test(mediaText) && !/#EXT-X-PLAYLIST-TYPE:VOD/.test(mediaText), fmp4, referer: pick.referer, origin: pick.origin };
    }
  }
  if (dash) return { ...base, url: dash.url, kind: 'dash', live: false, referer: dash.referer, origin: dash.origin };
  if (file) return { ...base, url: file.url, kind: 'file', live: false, referer: file.referer, origin: file.origin };
  if (page && page.src.startsWith('blob:')) return { error: "Couldn't find this video's stream. Reload the page, start the video, then try again" };
  return { error: 'No video on this page to cast. Start the video first' };
}
function castUpdate(patch) { if (castSt.s) { Object.assign(castSt.s, patch); sendCast(); } }
function castEnd(msg) {
  clearInterval(castPoll); castPoll = 0;
  const s = castSession; castSession = null;
  if (s) s.removeAllListeners();
  if (castRelay) { castRelay.ctx = null; castRelay.stop(); castRelay = null; }
  castSt.s = null; sendCast();
  if (msg) uiToast(msg, 'cast', 5000);
}
async function castTo(devId, tab) {
  tab = tab || activeTab();
  const dev = castSt.devices.find(d => d.id === devId);
  if (!dev || !tab || !tab.view || !/^https?:/i.test(tab.url)) return;
  if (castSession) { const old = castSession; castEnd(); old.stop(); }
  castSt.s = { dev, tabId: tab.id, title: tab.title || hostOf(tab.url), state: 'connecting', time: 0, duration: 0, live: false, at: Date.now(), volume: null, muted: false, error: '' };
  sendCast();
  const fail = (msg) => { if (castSt.s && castSt.s.dev === dev) { castUpdate({ state: 'error', error: msg }); const s = castSession; castSession = null; if (s) { s.removeAllListeners(); s.close('failed'); } if (castRelay) { castRelay.stop(); castRelay = null; } } };
  const what = await castableOf(tab);
  if (!castSt.s || castSt.s.dev !== dev) return;
  if (what.error) return fail(what.error);
  if (dev.video === false) {
    if (what.kind === 'youtube') return fail(`${dev.name} is a speaker, so it can't show YouTube videos. Pick a TV`);
  }
  castUpdate({ title: what.title, live: what.live });
  const s = new castLib.CastSession(dev); castSession = s;
  s.on('volume', (v) => castUpdate({ volume: v.level, muted: !!v.muted }));
  s.on('status', (st) => {
    if (castSession !== s) return;
    const p = { at: Date.now() };
    if (typeof st.currentTime === 'number') p.time = st.currentTime;
    if (st.media && typeof st.media.duration === 'number' && st.media.duration > 0) p.duration = st.media.duration;
    if (st.playerState) p.state = st.playerState;
    if (st.playerState === 'IDLE' && st.idleReason) {
      if (st.idleReason === 'FINISHED') { castEnd('Finished playing on ' + dev.name); s.stop(); return; }
      if (st.idleReason === 'ERROR') { fail("The TV couldn't keep playing this video"); return; }
      if (st.idleReason === 'CANCELLED' || st.idleReason === 'INTERRUPTED') { castEnd(); s.close('ended'); return; }
    }
    castUpdate(p);
  });
  s.on('closed', (why) => { if (castSession === s) castEnd(why === 'stopped' ? '' : `Casting stopped: ${why}`); });
  try {
    await s.connect();
    if (castSession !== s) return s.close('replaced');
    if (what.kind === 'youtube') {
      await castLib.castYouTube(s, (u, o) => net.fetch(u, { ...o, credentials: 'omit', cache: 'no-store' }), what);
      if (castSession !== s) return;
      castUpdate({ state: 'BUFFERING', time: what.time || 0, at: Date.now() });
      for (const f of tab.view.webContents.mainFrame.framesInSubtree) f.executeJavaScript("document.querySelectorAll('video,audio').forEach(v => v.pause())").catch(() => {});
      s.status();
      clearInterval(castPoll);
      castPoll = setInterval(() => { if (castSession === s) s.status(); }, 3000);
      return;
    }
    castRelay = new castLib.Relay(fetchVia(tab.view.webContents.session));
    castRelay.ctx = { referer: what.referer || tab.url, origin: what.origin || '' };
    await castRelay.start();
    await s.launch();
    if (castSession !== s) return;
    const lanIp = castLib.lanIpFor(dev.host);
    const media = {
      contentId: castRelay.urlFor(what.url, lanIp),
      contentType: what.kind === 'hls' ? 'application/x-mpegurl' : what.kind === 'dash' ? 'application/dash+xml' : (/\.webm(\?|$)/i.test(what.url) ? 'video/webm' : 'video/mp4'),
      streamType: what.live ? 'LIVE' : 'BUFFERED',
      metadata: { metadataType: 0, title: what.title, subtitle: hostOf(tab.url), images: what.poster ? [{ url: what.poster }] : [] },
    };
    if (what.kind === 'hls' && what.fmp4) { media.hlsSegmentFormat = 'fmp4'; media.hlsVideoSegmentFormat = 'fmp4'; }
    const st = await s.load(media, !what.live && what.time > 5 ? what.time : 0);
    if (castSession !== s) return;
    castUpdate({ state: st.playerState || 'BUFFERING', time: st.currentTime || 0, at: Date.now() });
    // The tab stops playing here: the TV has it now.
    for (const f of tab.view.webContents.mainFrame.framesInSubtree) f.executeJavaScript("document.querySelectorAll('video,audio').forEach(v => v.pause())").catch(() => {});
    clearInterval(castPoll);
    castPoll = setInterval(() => { if (castSession === s) s.status(); }, 5000);
  } catch (e) {
    const msg = String(e && e.message || '');
    if (castSession === s) fail(/EHOSTUNREACH|ECONNREFUSED|ETIMEDOUT|ENETUNREACH|Couldn't reach/i.test(msg) ? `Couldn't reach ${dev.name}. Make sure it's on and on the same Wi-Fi`
      : /EADDR|EACCES/i.test(msg) ? "Drift couldn't share the video on your network. Allow Drift through Windows Firewall (private networks) and try again"
      : msg || "Couldn't cast");
  }
}
function castCmd(cmd, val) {
  const s = castSession; if (!s) { if (cmd === 'stop' || cmd === 'dismiss') { castSt.s = null; sendCast(); } return; }
  if (cmd === 'play') { castUpdate({ state: 'PLAYING', at: Date.now() }); s.media('PLAY'); }
  else if (cmd === 'pause') { const c = castSt.s; castUpdate({ state: 'PAUSED', time: c.time + (c.state === 'PLAYING' ? (Date.now() - c.at) / 1000 : 0), at: Date.now() }); s.media('PAUSE'); }
  else if (cmd === 'seek' && isFinite(val)) { castUpdate({ time: Math.max(0, +val), at: Date.now() }); s.media('SEEK', { currentTime: Math.max(0, +val) }); }
  else if (cmd === 'volume' && isFinite(val)) { castUpdate({ volume: Math.max(0, Math.min(1, +val)), muted: false }); s.volume({ level: Math.max(0, Math.min(1, +val)) }); }
  else if (cmd === 'mute') { const m = !(castSt.s && castSt.s.muted); castUpdate({ muted: m }); s.volume({ muted: m }); }
  else if (cmd === 'stop') { castEnd(); s.stop(); }
}
// Open the AI panel (in this window's side panel), optionally starting a task on the page:
// 'summarize', or 'ask' with the selected text.
function openAI(task, text) {
  if (!cur) return;
  const sd = cur.side, st = sd && sd.open && sd.tab;
  if (st && st.view && /^drift:\/\/ai/.test(st.url)) {
    if (task) st.view.webContents.executeJavaScript(`window.driftAI && window.driftAI.run(${JSON.stringify(task)}, ${JSON.stringify(String(text || '').slice(0, 8000))})`).catch(() => {});
    else setSidePanel(false);
    return;
  }
  const q = new URLSearchParams(); if (task) q.set('task', task); if (text) q.set('text', String(text).slice(0, 8000));
  setSidePanel(true, 'drift://ai/' + (q.toString() ? '?' + q : ''), { temp: true });
}

// ---------------------------------------------------------------------------
// Settings helper (also used by shortcuts)
// ---------------------------------------------------------------------------

// Windows 11's "Mica" material: the desktop shows through, blurred, behind Drift's own parts
// (the sidebar and toolbar are drawn see-through when it's on; pages stay solid).
function applyMica(w) {
  if (!w || w.isDestroyed() || process.platform !== 'win32' || typeof w.setBackgroundMaterial !== 'function') return;
  try {
    w.setBackgroundMaterial(settings.mica ? 'mica' : 'none');
    w.setBackgroundColor(settings.mica ? '#00000000' : (isDark() ? '#141417' : '#ebebef'));
  } catch (e) { console.error('[mica]', e.message); }
}
function setSetting(key, value) {
  settings[key] = value; saveSettings();
  if (key === 'mica') forEachWin(() => applyMica(win));
  if (['titleBar', 'bookmarksBar', 'sidebarRail', 'compact', 'pageStyle', 'corners'].includes(key)) forEachWin(() => { if (key === 'compact' && (overlay === 'peek' || overlay === 'peektop')) overlay = null; layout(); });
  if (['compact', 'pageStyle', 'corners'].includes(key)) forEachWin(() => { for (const t of tabs) if (t.view) checkVideo(t); });
  if (key === 'compact') updateCompactWatch();
  if (['scrollbars', 'accent', 'palette'].includes(key)) refreshScrollbars();
  if (key === 'webgpu' && ui && !ui.webContents.isDestroyed()) ui.webContents.send('toast', { text: 'Restart Drift to apply the WebGPU setting.', icon: 'info' });
  if (key === 'shareProcesses' && ui && !ui.webContents.isDestroyed()) ui.webContents.send('toast', { text: 'Restart Drift to apply this.', icon: 'info' });
  if (key === 'workspaces') setWorkspacesOn(!!value);
  if (key === 'startupBoost') applyStartupBoost();
  if (key === 'theme') nativeTheme.themeSource = value;
  if (key === 'autoTidy' || key === 'tidyHours') sendTidied();
  if (['theme', 'accent', 'searchEngine', 'wallpaper', 'wallpaperDim', 'wallpaperBlur', 'wallpaperNewTab'].includes(key)) refreshNewTabs();
  if (key === 'forceDark') {
    for (const t of allTabs()) if (t.view && !isInternal(t.url) && wantsDark(t.url) !== !!t.dark) { useTab(t); rebuildView(t); }
  }
  push();
}

function toggleForceDarkSite() {
  const t = activeTab(); if (!t) return;
  const h = hostOf(t.url); if (!h) return;
  if (!settings.forceDark) { settings.forceDarkOff = settings.forceDarkOff.filter(x => x !== h); setSetting('forceDark', true); return; }
  if (settings.forceDarkOff.includes(h)) settings.forceDarkOff = settings.forceDarkOff.filter(x => x !== h);
  else settings.forceDarkOff.push(h);
  saveSettings();
  for (const x of allTabs()) if (x.view && hostOf(x.url) === h && wantsDark(x.url) !== !!x.dark) { useTab(x); rebuildView(x); }
  push();
}

// ---------------------------------------------------------------------------
// Wallpapers
// ---------------------------------------------------------------------------

const wallpaperDir = () => file('wallpapers');

function wallpaperCss() {
  const w = settings.wallpaper || '';
  if (w.startsWith('builtin:')) { const b = WALLPAPERS.find(x => x.id === w.slice(8)); return b ? b.css : ''; }
  if (w.startsWith('file:')) return `url("drift://wallpaper/${encodeURIComponent(w.slice(5))}") center / cover no-repeat, #111`;
  return '';
}

// Windows keeps a copy of the current desktop background here.
function desktopWallpaperPath() {
  if (process.platform !== 'win32') return '';
  // Checked at most every 30 s: the sidebar state is sent many times a second while pages load.
  if (desktopWpCache && Date.now() - desktopWpCache.at < 30000) return desktopWpCache.p;
  const p = path.join(process.env.APPDATA || '', 'Microsoft', 'Windows', 'Themes', 'TranscodedWallpaper');
  let out = ''; try { out = fs.statSync(p).size > 0 ? p : ''; } catch {}
  desktopWpCache = { p: out, at: Date.now() };
  return out;
}
let desktopWpCache = null;

function useWallpaperFile(src, ext) {
  fs.mkdirSync(wallpaperDir(), { recursive: true });
  const name = `custom-${Date.now()}${ext}`;
  fs.copyFileSync(src, path.join(wallpaperDir(), name));
  // Remove previously chosen custom images.
  for (const f of fs.readdirSync(wallpaperDir())) if (f !== name) { try { fs.unlinkSync(path.join(wallpaperDir(), f)); } catch {} }
  setSetting('wallpaper', 'file:' + name);
}

async function chooseWallpaper() {
  const dlgCtx = cur;   // the dialog stays open while other windows' events change the current one
  const r = await dialog.showOpenDialog(win, { title: 'Choose a wallpaper', properties: ['openFile'],
    filters: [{ name: 'Images', extensions: ['jpg', 'jpeg', 'png', 'webp', 'gif', 'avif', 'bmp'] }] });
  if (r.canceled || !r.filePaths[0]) return; if (!windows.includes(dlgCtx)) return; useWin(dlgCtx);
  try { useWallpaperFile(r.filePaths[0], path.extname(r.filePaths[0]).toLowerCase()); }
  catch (e) { askBox(win, { type: 'error', message: "Couldn't use that image", detail: e.message }); }
}

// ---------------------------------------------------------------------------
// Bookmarks
// ---------------------------------------------------------------------------

const sendBookmarks = debounce(() => {
  const withIcons = (items) => items.map(it => it.type === 'folder' ? { ...it, children: withIcons(it.children) }
    : { ...it, icon: (it.icon && it.icon.startsWith('data:')) ? it.icon : (faviconStore[hostOf(it.url)] || '') });
  if (bookmarks) sendAll('bookmarks', withIcons(bookmarks.bar));
  push();
  setTimeout(() => prefetchBookmarkIcons().catch(() => {}), 1500);
  setTimeout(prepareBookmarkMenuIcons, 500);
}, 30);

// Bookmarks (imported ones especially) may point at sites never opened in Drift, so they
// have no cached icon. Fetch one in the background for each such host.
const bmIconTried = new Set();
let bmIconRunning = false;
// Hosts with no icon anywhere aren't asked again for a week (they used to be retried at every start).
let iconMisses = null;
const saveIconMisses = debounceSave(() => writeJSON('icon-misses.json', iconMisses), 3000);
async function prefetchBookmarkIcons() {
  if (bmIconRunning || !bookmarks) return;
  bmIconRunning = true;
  try {
    const hosts = [...new Set(bookmarks.all().map(b => b.url && /^https?:/.test(b.url) ? hostOf(b.url) : '').filter(Boolean))]
      .filter(h => !faviconStore[h] && !bmIconTried.has(h));
    if (!iconMisses) iconMisses = readJSON('icon-misses.json', {});
    const WEEK = 7 * 864e5;
    for (let i = hosts.length - 1; i >= 0; i--) if (Date.now() - (iconMisses[hosts[i]] || 0) < WEEK) hosts.splice(i, 1);
    let got = 0;
    const work = async (host) => {
      bmIconTried.add(host);
      const bare = host.replace(/^www\./, '');
      const cands = [
        `https://www.google.com/s2/favicons?domain=${encodeURIComponent(bare)}&sz=32`,
        `https://icons.duckduckgo.com/ip3/${bare}.ico`,
        `https://${host}/favicon.ico`,
      ];
      for (const c of cands) {
        const data = await fetchFavicon(c);
        if (data && data.length < 60000) { faviconStore[host] = data; got++; return; }
      }
      iconLog(`NO ICON for bookmark host ${host}`);
      iconMisses[host] = Date.now(); saveIconMisses();
    };
    for (let i = 0; i < hosts.length; i += 4) {
      await Promise.all(hosts.slice(i, i + 4).map(h => work(h).catch(() => {})));
      if (got) { saveFavicons(); sendBookmarks(); got = 0; }
    }
  } finally { bmIconRunning = false; }
}

function toggleBookmarkActive() {
  const t = activeTab(); if (!t || isInternal(t.url)) return;
  const existing = bookmarks.findByUrl(t.url);
  // Already bookmarked: open the edit dialog (it has Delete), like Chrome's star.
  if (existing) ui.webContents.send('bm-edit', { id: existing.id, type: 'link', title: existing.title, url: existing.url });
  else {
    const b = bookmarks.add({ title: t.title || hostOf(t.url), url: t.url, icon: t.favicon });
    ui.webContents.send('toast', { text: 'Added to bookmarks bar', icon: 'starfill', action: { label: 'Edit', bm: b.id } });
  }
  sendBookmarks();
}

function openBookmark(item, newTab, background) {
  if (!item) return;
  if (item.type === 'folder') { for (const c of item.children) if (c.type === 'link') createTab(c.url, { activate: false }); return; }
  if (newTab) createTab(item.url, { activate: !background });
  else navigate(item.url);
}

// Site icons for native menus (folder menus, overflow), from the saved favicons. Native menus
// only take PNG/JPEG, so other formats (SVG, ICO) are drawn to a PNG once by the UI page.
const menuIconCache = new Map();   // icon data URL -> 16px nativeImage (null while unusable)
function toPngInUi(dataUrl, size = 32) {
  const ui = anyUi();
  if (!ui) return Promise.resolve(null);
  return ui.webContents.executeJavaScript(`(async () => {
    const img = new Image(); img.src = ${JSON.stringify(dataUrl)}; await img.decode();
    const c = document.createElement('canvas'); c.width = c.height = ${size};
    c.getContext('2d').drawImage(img, 0, 0, ${size}, ${size}); return c.toDataURL('image/png');
  })()`).catch(() => null);
}
async function prepareMenuIcon(data) {
  if (menuIconCache.has(data)) return;
  menuIconCache.set(data, null);
  let img = null;
  try { img = nativeImage.createFromDataURL(data); } catch {}
  if (!img || img.isEmpty()) { const png = await toPngInUi(data); if (png) img = nativeImage.createFromDataURL(png); }
  if (img && !img.isEmpty()) menuIconCache.set(data, img.resize({ width: 16, height: 16, quality: 'best' }));
  else menuIconCache.delete(data);   // try again next time
  if (menuIconCache.size > 600) menuIconCache.clear();
}
// Called when bookmarks change, so icons are ready before a folder menu opens.
function prepareBookmarkMenuIcons() {
  if (!bookmarks) return;
  for (const b of bookmarks.all()) { const d = faviconStore[hostOf(b.url)]; if (d && d.startsWith('data:image/')) prepareMenuIcon(d); }
  if (folderMenuIcon === null) {
    folderMenuIcon = undefined;
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="${isDark() ? '#c8c8d0' : '#55555f'}" stroke-width="1.8" stroke-linejoin="round"><path d="M3.5 7a2 2 0 0 1 2-2h4l2 2.5h7a2 2 0 0 1 2 2V17a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z"/></svg>`;
    toPngInUi('data:image/svg+xml;base64,' + Buffer.from(svg).toString('base64')).then(png => {
      folderMenuIcon = png ? nativeImage.createFromDataURL(png).resize({ width: 16, height: 16, quality: 'best' }) : null;
    });
  }
}
function menuIcon(url) {
  const data = faviconStore[hostOf(url)] || '';
  return (data && menuIconCache.get(data)) || undefined;
}
let folderMenuIcon = null;
function folderIcon() { return folderMenuIcon || undefined; }
function bookmarkMenuItems(items) {
  return items.map(it => it.type === 'folder'
    ? { label: it.title || 'Folder', icon: folderIcon(), submenu: it.children.length ? [
        ...bookmarkMenuItems(it.children), { type: 'separator' },
        { label: `Open all (${it.children.filter(c => c.type === 'link').length})`, click: () => openBookmark(it, true, true) }] : [{ label: '(empty)', enabled: false }] }
    : { label: (it.title || it.url).slice(0, 60), icon: menuIcon(it.url), click: (_m, _w, ev) => openBookmark(it, ev && (ev.ctrlKey || ev.metaKey), false) });
}

function bookmarkContextMenu(id) {
  const hit = bookmarks.find(id); if (!hit) return;
  const it = hit.item;
  const t = activeTab();
  popupMenu([
    ...(it.type === 'link' ? [
      { label: 'Open', click: () => openBookmark(it, false) },
      { label: 'Open in new tab', click: () => openBookmark(it, true, false) },
      { label: 'Open in new window', click: () => newWindow([it.url]) },
      { label: 'Copy link', click: () => copyLink(it.url) },
    ] : [
      { label: 'Open all in new tabs', click: () => openBookmark(it, true, true) },
      { label: 'Open all in new window', enabled: it.children.some(c => c.type === 'link'), click: () => newWindow(it.children.filter(c => c.type === 'link').map(c => c.url)) },
    ]),
    { type: 'separator' },
    { label: 'Edit…', click: () => ui.webContents.send('bm-edit', { id: it.id, type: it.type, title: it.title, url: it.url || '' }) },
    { label: 'Delete', click: () => { bookmarks.remove(it.id); sendBookmarks(); } },
    { type: 'separator' },
    { label: 'Add current page', enabled: !!t && !isInternal(t.url), click: () => toggleBookmarkActive() },
    { label: 'Add folder…', click: () => ui.webContents.send('bm-edit', { id: null, type: 'folder', title: '', url: '' }) },
    { label: 'Hide bookmarks bar', click: () => setSetting('bookmarksBar', false) },
  ]);
}

async function importBookmarksFrom(source) {
  try {
    let items, name;
    if (source === 'file') {
      const dlgCtx = cur;   // the dialog stays open while other windows' events change the current one
      const r = await dialog.showOpenDialog(win, { title: 'Import bookmarks', properties: ['openFile'],
        filters: [{ name: 'Bookmarks file', extensions: ['html', 'htm', 'json'] }] });
      if (r.canceled || !r.filePaths[0]) return; if (!windows.includes(dlgCtx)) return; useWin(dlgCtx);
      const text = fs.readFileSync(r.filePaths[0], 'utf8');
      items = /^\s*\{/.test(text) ? fromChromiumJSON(r.filePaths[0]) : fromNetscapeHTML(text);
      name = path.basename(r.filePaths[0]);
    } else {
      const prof = chromiumProfiles().find(p => p.name === source);
      if (!prof) throw new Error(`Couldn't find ${source}'s bookmarks on this PC.`);
      items = fromChromiumJSON(prof.file); name = source;
    }
    const n = bookmarks.merge(items, name);
    sendBookmarks();
    ui.webContents.send('toast', { text: `Imported ${n} bookmark${n === 1 ? '' : 's'} from ${name}`, icon: 'starfill' });
  } catch (e) {
    askBox(win, { type: 'error', message: "Couldn't import bookmarks", detail: e.message });
  }
}

async function exportBookmarks() {
  const dlgCtx = cur;   // the dialog stays open while other windows' events change the current one
  const r = await dialog.showSaveDialog(win, { title: 'Export bookmarks', defaultPath: path.join(app.getPath('documents'), 'drift-bookmarks.html'),
    filters: [{ name: 'Bookmarks file', extensions: ['html'] }] });
  if (r.canceled || !r.filePath) return; if (!windows.includes(dlgCtx)) return; useWin(dlgCtx);
  fs.writeFileSync(r.filePath, toNetscapeHTML(bookmarks.bar));
  ui.webContents.send('toast', { text: 'Bookmarks exported', icon: 'starfill' });
}

// ---------------------------------------------------------------------------
// Passwords
// ---------------------------------------------------------------------------

// Drift's own question box, in place of Windows' plain one: same options and same answer as
// dialog.showMessageBox ({ response, checkboxChecked }). kind 'card' shows it as a small card
// under the address bar (save password, site permissions); otherwise a dialog in the window.
// Falls back to the Windows box only if the window's interface isn't there to show it.
const asks = new Map(); let askSeq = 0;
function askBox(w, o = {}) {
  const c = windows.find(x => x.win === w) || cur;
  const u = c && c.ui && !c.ui.webContents.isDestroyed() && !c.ui.webContents.isLoading() ? c.ui.webContents : null;
  if (!u) return dialog.showMessageBox(w, o);
  const buttons = (o.buttons && o.buttons.length ? o.buttons : ['OK']).map(String);
  const cancelId = Number.isInteger(o.cancelId) ? o.cancelId : (buttons.length > 1 ? buttons.length - 1 : 0);
  let icon = '';
  try { if (o.icon && typeof o.icon !== 'string' && !o.icon.isEmpty()) icon = o.icon.resize({ width: 48 }).toDataURL(); } catch {}
  return new Promise((resolve) => {
    const id = ++askSeq;
    asks.set(id, { resolve, cancelId, check: !!o.checkboxChecked, ctx: c });
    u.send('ask', { id, kind: o.kind === 'card' ? 'card' : 'dialog', type: o.type || 'none', glyph: typeof o.icon === 'string' ? o.icon : '',
      img: icon, title: String(o.title || ''), message: String(o.message || ''), detail: String(o.detail || ''), buttons,
      defaultId: Number.isInteger(o.defaultId) ? o.defaultId : 0, cancelId, looks: Array.isArray(o.looks) ? o.looks.map(String) : null, checkbox: o.checkboxLabel ? String(o.checkboxLabel) : '', checked: !!o.checkboxChecked });
  });
}
function answerAsk(id, response, checked) {
  const a = asks.get(id); if (!a) return;
  asks.delete(id);
  a.resolve({ response: Number.isInteger(response) && response >= 0 ? response : a.cancelId, checkboxChecked: checked === undefined ? a.check : !!checked });
}

let pendingLogin = null;     // { wcId, url, username, password, timer }

function listPasswords() {
  return passwords.entries.map(e => ({ id: e.id, url: e.url, host: hostOf(e.url), username: e.username, updated: e.updated }))
    .sort((a, b) => a.host.localeCompare(b.host) || a.username.localeCompare(b.username));
}
const sendPasswords = () => { sendAll('passwords', listPasswords()); push(); };

async function offerSavePassword() {
  const p = pendingLogin; pendingLogin = null;
  if (!p) return;
  clearTimeout(p.timer);
  if (!settings.offerPasswords || passwords.isNever(p.url)) return;
  const same = passwords.forUrl(p.url).find(e => e.username === p.username);
  if (same && same.password === p.password) return;
  const host = hostOf(p.url);
  const from = wcToTab.get(p.wcId); if (from) useTab(from);
  const r = await askBox(win, {
    kind: 'card', icon: 'key',
    type: 'question', title: 'Save password',
    message: same ? `Update your saved password for ${host}?` : `Save password for ${host}?`,
    detail: p.username ? `Username: ${p.username}` : 'No username was detected.',
    buttons: [same ? 'Update' : 'Save', 'Not now', 'Never for this site'], defaultId: 0, cancelId: 1,
  });
  if (r.response === 0) { passwords.upsert({ url: p.url, username: p.username, password: p.password }); sendPasswords(); }
  if (r.response === 2) passwords.addNever(p.url);
}

async function importPasswords() {
  const dlgCtx = cur;   // the dialog stays open while other windows' events change the current one
  const r = await dialog.showOpenDialog(win, { title: 'Import passwords (CSV)', properties: ['openFile'],
    filters: [{ name: 'Password export (CSV)', extensions: ['csv'] }] });
  if (r.canceled || !r.filePaths[0]) return; if (!windows.includes(dlgCtx)) return; useWin(dlgCtx);
  try {
    const res = passwords.importCSV(fs.readFileSync(r.filePaths[0], 'utf8'));
    sendPasswords();
    askBox(win, { type: 'info', message: 'Passwords imported',
      detail: `${res.added} added, ${res.updated} updated${res.skipped ? `, ${res.skipped} skipped (duplicates or not a website login)` : ''}.\n\nThe CSV file still contains your passwords in plain text. Delete it once you've checked everything imported.` });
  } catch (e) {
    askBox(win, { type: 'error', message: "Couldn't import passwords", detail: e.message });
  }
}

// ---------------------------------------------------------------------------
// Saved forms (autofill.js): name, email, phone and address, offered on web forms.
// ---------------------------------------------------------------------------
let pendingForm = null;      // { wcId, url, fields, timer }
const listForms = () => autofill.sorted().map(e => ({ ...e }));
const sendForms = () => { sendAll('forms', listForms()); push(); };

async function offerSaveForm() {
  const p = pendingForm; pendingForm = null;
  if (!p) return;
  clearTimeout(p.timer);
  if (!settings.offerSaveForms || !autofill) return;
  const same = autofill.match(p.fields);
  const adds = same ? autofill.additions(same, p.fields) : null;
  if (same && !Object.keys(adds).length) return;        // already saved
  const from = wcToTab.get(p.wcId); if (from) useTab(from);
  const f = p.fields;
  const who = f.name || [f.given, f.family].filter(Boolean).join(' ') || f.email || '';
  const where = [f.street, f.city, [f.state, f.zip].filter(Boolean).join(' ')].filter(Boolean).join(', ');
  const r = await askBox(win, {
    kind: 'card', icon: 'form', type: 'question', title: 'Save address',
    message: same ? 'Add the new details to your saved info?' : 'Save this address in Drift?',
    detail: [who, where].filter(Boolean).join('\n') + '\n\nDrift can then fill it in on forms for you. You can change or delete it in Settings → Saved forms.',
    buttons: [same ? 'Update' : 'Save', 'Not now', 'Stop asking'], defaultId: 0, cancelId: 1,
  });
  if (r.response === 0) { if (same) autofill.update(same.id, { ...same, ...adds }); else autofill.add(f); sendForms(); }
  if (r.response === 2) setSetting('offerSaveForms', false);
}

async function exportPasswords() {
  const ok = await askBox(win, { type: 'warning', buttons: ['Export', 'Cancel'], defaultId: 1, cancelId: 1,
    message: 'Export passwords?', detail: 'The exported file is NOT encrypted. Anyone who can open it can read all your passwords.' });
  if (ok.response !== 0) return;
  const dlgCtx = cur;   // the dialog stays open while other windows' events change the current one
  const r = await dialog.showSaveDialog(win, { title: 'Export passwords', defaultPath: path.join(app.getPath('documents'), 'drift-passwords.csv'),
    filters: [{ name: 'CSV', extensions: ['csv'] }] });
  if (r.canceled || !r.filePath) return; if (!windows.includes(dlgCtx)) return; useWin(dlgCtx);
  fs.writeFileSync(r.filePath, passwords.exportCSV(), { mode: 0o600 });
}

// Messages from web pages (page-preload.js). Only real tabs may ask, and the site
// is taken from the requesting frame itself, never from what the page says.
// ---------------------------------------------------------------------------
// Performance log, for tracking down lag on a user's machine. Off unless a file named
// "perf-log" exists in Drift's data folder; then every 2 s it writes which processes are
// using CPU (each tab by site, extensions, graphics, Drift itself) to logs\perf.log, plus any
// moment Drift's main thread was frozen.
// ---------------------------------------------------------------------------
let perfNote = () => {};   // replaced by the performance log when it's on
const perfCounts = {};      // sidebar updates sent per window since the last log line
function startPerfLog() {
  let st; try { st = fs.statSync(file('perf-log')); } catch { return; }
  // Diagnostics are for a short investigation: they switch themselves off after two days.
  if (Date.now() - st.mtimeMs > 2 * 864e5) { fs.promises.unlink(file('perf-log')).catch(() => {}); fs.promises.unlink(file('perf-trace')).catch(() => {}); return; }
  const out = path.join(file('logs'), 'perf.log');
  let buf = '';
  const log = (line) => { buf += `${new Date().toISOString().slice(11, 23)} ${line}\n`; };
  const flush = async () => {
    if (!buf) return; const text = buf; buf = '';
    try {
      await fs.promises.mkdir(file('logs'), { recursive: true });
      try { if ((await fs.promises.stat(out)).size > 3e6) await fs.promises.rename(out, out + '.old'); } catch {}
      await fs.promises.appendFile(out, text);
    } catch {}
  };
  perfNote = (line) => { log(line); flush(); };
  log(`--- start Drift ${app.getVersion()} (Chromium ${process.versions.chrome}) ${process.platform} ${require('os').cpus().length} cores`);
  // Main-thread freezes: a 50 ms timer that fires late means the browser couldn't respond.
  let last = Date.now();
  let onFreeze = () => {};
  setInterval(() => { const now = Date.now(), late = now - last - 50; last = now; if (late > 150) { log(`FREEZE main thread blocked ${late} ms`); try { onFreeze(late); } catch {} } }, 50).unref();
  const extName = (id) => { try { const e = extApi().getExtension(id); return e ? localize(e.manifest.name || e.name, e) : id; } catch { return id; } };
  setInterval(() => {
    const labels = new Map();
    for (const wc of webContents.getAllWebContents()) {
      try {
        const pid = wc.getOSProcessId(), url = wc.getURL(), type = wc.getType();
        let label;
        const uc = ctxOfUi(wc);
        if (uc) label = `Drift sidebar #${windows.indexOf(uc) + 1}`;
        else if (/^chrome-extension:/.test(url)) label = `ext:${extName(new URL(url).hostname)}${type === 'backgroundPage' ? ' (background)' : ''}`;
        else { const t = wcToTab.get(wc.id), tc = t && ctxOfTab(t); label = `tab:${hostOf(url) || url.slice(0, 40)}${tc ? '@' + (windows.indexOf(tc) + 1) : ''}${t && tc && t.id === (tc === cur ? activeId : tc.activeId) ? '*' : ''}${t && t.audible ? '♪' : ''}`; }
        labels.set(pid, labels.has(pid) ? labels.get(pid) + ' + ' + label : label);
      } catch {}
    }
    const rows = app.getAppMetrics().map(m => ({ label: labels.get(m.pid) || (m.type === 'Tab' ? 'worker/extension' : m.type) + (m.serviceName ? ':' + m.serviceName.replace(/^.*\./, '') : ''),
      cpu: m.cpu.percentCPUUsage, mb: Math.round(m.memory.workingSetSize / 1024), pid: m.pid }));
    const total = rows.reduce((a, r) => a + r.cpu, 0);
    rows.sort((a, b) => b.cpu - a.cpu);
    const ups = Object.entries(perfCounts).map(([k, v]) => `${k}:${v}`).join(' '); for (const k of Object.keys(perfCounts)) delete perfCounts[k];
    const fw = windows.findIndex(c => c.win && !c.win.isDestroyed() && c.win.isFocused());
    log(`cpu ${total.toFixed(0)}% | windows ${windows.length} (focused #${fw + 1})${ups ? ' | sidebar updates ' + ups : ''} | ` + rows.filter(r => r.cpu >= 1 || /\*/.test(r.label)).map(r => `${r.label} ${r.cpu.toFixed(0)}% ${r.mb}MB`).join(' | '));
    flush();
  }, 2000).unref();
  // Pages that freeze: Chromium's long-animation-frame timing names the scripts that ran (the
  // site's own, or an extension's) and how long style/layout and rendering took.
  const LOAF = `(() => {
    if (window.__driftLoaf) return 0;
    const a = window.__driftLoaf = [];
    try {
      new PerformanceObserver((l) => { for (const e of l.getEntries()) if (e.duration > 120) a.push({
        t: Math.round(e.startTime), d: Math.round(e.duration), block: Math.round(e.blockingDuration || 0),
        render: e.renderStart ? Math.round(e.startTime + e.duration - e.renderStart) : 0,
        style: e.styleAndLayoutStart ? Math.round(e.startTime + e.duration - e.styleAndLayoutStart) : 0,
        scripts: (e.scripts || []).filter(x => x.duration > 15).map(x => ({ src: (x.sourceURL || '').slice(0, 100), fn: (x.sourceFunctionName || '').slice(0, 40),
          inv: (x.invoker || '').slice(0, 60), d: Math.round(x.duration), layout: Math.round(x.forcedStyleAndLayoutDuration || 0) })),
      }); }).observe({ type: 'long-animation-frame', buffered: true });
    } catch (e) { a.push({ err: String(e) }); }
    return 0;
  })()`;
  const READ = `(() => { const a = window.__driftLoaf || []; const out = a.splice(0); return JSON.stringify(out); })()`;
  const instrument = (wc, label) => {
    const arm = () => { if (!wc.isDestroyed()) wc.executeJavaScriptInIsolatedWorld(1997, [{ code: LOAF }]).catch(() => {}); };
    const collect = () => {
      if (wc.isDestroyed()) return;
      wc.executeJavaScriptInIsolatedWorld(1997, [{ code: READ }]).then((j) => {
        let list = []; try { list = JSON.parse(j); } catch {}
        const where = label();
        for (const e of list) {
          if (e.err) { log(`${where} long-frame timing unavailable: ${e.err}`); continue; }
          log(`SLOW FRAME ${where} at +${e.t}ms: ${e.d}ms (blocking ${e.block}, style/layout ${e.style}, render ${e.render})` +
            e.scripts.map(x => `\n      script ${x.d}ms${x.layout ? ` (forced layout ${x.layout}ms)` : ''} ${x.src || '(inline)'} ${x.fn} [${x.inv}]`).join(''));
        }
        if (list.length) flush();
      }).catch(() => {});
    };
    wc.on('dom-ready', arm);
    wc.on('did-finish-load', () => { arm(); setTimeout(collect, 1500); setTimeout(collect, 8000); });
    const iv = setInterval(collect, 10000); iv.unref();
    wc.once('destroyed', () => clearInterval(iv));
  };
  const labelOf = (wc) => () => { try { if (ui && wc === ui.webContents) return 'Drift sidebar'; const t = wcToTab.get(wc.id); return `tab:${hostOf(wc.getURL()) || wc.getURL().slice(0, 40)}${t && t.dark ? ' (force dark)' : ''}`; } catch { return '?'; } };
  app.on('web-contents-created', (_e, wc) => { if (wc.getType() === 'window' || wc.getType() === 'browserView') instrument(wc, labelOf(wc)); });
  for (const wc of webContents.getAllWebContents()) if (wc.getType() === 'window' || wc.getType() === 'browserView') { instrument(wc, labelOf(wc)); try { wc.executeJavaScriptInIsolatedWorld(1997, [{ code: LOAF }]).catch(() => {}); } catch {} }
  // What a freeze was made of: a CPU profile of Drift's own code, saved only when the main
  // thread froze (a few per run). (A rolling Chromium trace was tried too: too heavy.)
  const insp = require('inspector'), prof = new insp.Session(); prof.connect();
  const post = (m, p) => new Promise((res, rej) => prof.post(m, p || {}, (e, r) => e ? rej(e) : res(r)));
  let profStart = 0, profSaved = 0, frozeSince = false;
  const startProf = () => post('Profiler.enable').then(() => post('Profiler.setSamplingInterval', { interval: 2000 })).then(() => post('Profiler.start')).then(() => { profStart = Date.now(); frozeSince = false; }).catch(() => {});
  startProf();
  const profTimer = setInterval(async () => {
    if (profSaved >= 4) { clearInterval(profTimer); post('Profiler.stop').catch(() => {}); return; }
    try {
      const { profile } = await post('Profiler.stop');
      if (frozeSince) { profSaved++; await fs.promises.writeFile(path.join(file('logs'), `freeze-${Date.now()}.cpuprofile`), JSON.stringify(profile)); log('CPU profile around the freeze saved'); flush(); }
    } catch {}
    startProf();
  }, 20000);
  profTimer.unref();
  onFreeze = () => { frozeSince = true; };
  // Read after startup: until the graphics process is up, Chromium reports everything as off.
  setTimeout(() => { try { const g = app.getGPUFeatureStatus(); log('gpu features: ' + Object.entries(g).map(([k, v]) => k + '=' + v).join(' ')); } catch {} }, 10000);
  app.getGPUInfo('basic').then((g) => { try { log('gpu: ' + (g.gpuDevice || []).map(d => `${d.vendorId}:${d.deviceId}${d.active ? '(active)' : ''} ${d.driverVersion || ''}`).join(', ') + ' ' + JSON.stringify(g.auxAttributes ? { gl: g.auxAttributes.glRenderer, angle: g.auxAttributes.displayType } : {})); } catch {} }).catch(() => {});
  app.on('child-process-gone', (_e, d) => log(`PROCESS GONE ${d.type} ${d.reason} ${d.exitCode}`));
  // Chromium's own graphics report (chrome://gpu): why acceleration is on or off.
  setTimeout(async () => {
    const v = new WebContentsView({ webPreferences: { sandbox: true, contextIsolation: true } });
    try {
      await v.webContents.loadURL('chrome://gpu');
      await new Promise(r => setTimeout(r, 4000));
      const text = await v.webContents.executeJavaScript(`(() => {
        const walk = (n) => { let t = ''; if (n.shadowRoot) t += walk(n.shadowRoot);
          for (const c of n.childNodes) t += c.nodeType === 3 ? (c.parentNode && c.parentNode.nodeName === 'STYLE' ? '' : c.textContent) : (c.nodeType === 1 || c.nodeType === 11 ? walk(c) : '');
          if (n.nodeType === 1 && /^(P|DIV|LI|TR|H\\d|TD|SPAN)$/.test(n.tagName)) t += n.tagName === 'TD' || n.tagName === 'SPAN' ? ' ' : '\\n';
          return t; };
        return walk(document.body).replace(/\\n\\s*\\n+/g, '\\n');
      })()`);
      await fs.promises.writeFile(path.join(file('logs'), 'gpu.txt'), text);
      log('gpu report saved to logs\\gpu.txt'); flush();
    } catch (e) { log('gpu report failed ' + e.message); }
    try { v.webContents.close(); } catch {}
  }, 6000);
  // Which extension service workers are running (they have no page of their own).
  setTimeout(() => { try { log('service workers: ' + Object.values(session.defaultSession.serviceWorkers.getAllRunning()).map(w => w.scope).join(', ')); } catch {} }, 8000);
}

// Warm up a connection (DNS, TCP, TLS) to a site the user is about to open: the address bar's
// selected suggestion, a bookmark or a link under the pointer. Once per site per 10 s.
const warmed = new Map();
function warmOrigin(target) {
  let origin; try { const u = new URL(toUrl(String(target || ''))); if (!/^https?:$/.test(u.protocol)) return; origin = u.origin; } catch { return; }
  const now = Date.now(); if (now - (warmed.get(origin) || 0) < 10000) return;
  warmed.set(origin, now); if (warmed.size > 200) warmed.clear();
  try { (cur && cur.private && privateSes ? privateSes : session.defaultSession).preconnect({ url: origin, numSockets: 1 }); } catch {}
}

// ---------------------------------------------------------------------------
// Default browser (Windows). Drift registers itself for this Windows user as a browser that
// can open web links and web files, so it's listed under Settings → Apps → Default apps.
// Windows doesn't let apps make themselves the default: the user picks Drift there.
// ---------------------------------------------------------------------------
const PROGID = 'DriftHTML';
// The installer puts its uninstaller next to Drift.exe; the usual install folder counts too.
const isInstalledCopy = () => {
  if (process.platform !== 'win32') return false;
  const dir = path.dirname(process.execPath);
  if (fs.existsSync(path.join(dir, 'Uninstall Drift.exe'))) return true;
  const programs = process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Programs').toLowerCase();
  return !!programs && ['drift-browser', 'drift'].some(n => dir.toLowerCase() === path.join(programs, n));
};

// Startup boost (Settings → Tabs & memory, off unless you turn it on): Windows starts Drift
// hidden when you sign in, with no window. Your settings, extensions, ad blocker and video
// protection (Widevine) load then, so the first time you open Drift its window comes from a
// Drift that's already running. Installed copy on Windows only (the portable zip can move).
let boostWaiting = null;     // set while a startup boost copy waits for you to open Drift
let canBoostCache = null;
function canBoost() { if (canBoostCache === null) canBoostCache = process.platform === 'win32' && isInstalledCopy(); return canBoostCache; }
function applyStartupBoost() {
  if (!canBoost()) return;
  const opts = { path: process.execPath, args: [BOOST_ARG] };
  try {
    const want = !!settings.startupBoost;
    if (app.getLoginItemSettings(opts).openAtLogin !== want) { app.setLoginItemSettings({ ...opts, openAtLogin: want }); launchLog(`startup boost ${want ? 'on: starts at sign-in' : 'off: removed from sign-in'}`); }
  } catch (e) { console.error('[boost]', e.message); }
}
// Stay ready (Settings → Tabs & memory, off unless you turn it on): closing Drift's only window
// hides it instead of quitting. Its tabs are put to sleep (so nothing keeps playing) and its
// sidebar stays built, so opening Drift again shows the window at once, like Edge's startup
// boost. Quit Drift (right-click the close button, or Ctrl+Shift+Q) still exits for real, and
// so does a downloaded update (it installs as Drift quits) and Windows signing out.
function canPark(ctx) {
  return !!settings.keepRunning && canBoost() && !quitting && !sessionEnding && !ctx.private && !ctx.parked
    && windows.length === 1 && updateState.status !== 'ready';
}
function parkWindow(ctx) {
  flushSaves();
  writeJSONSync('session.json', sessionSnapshot()); writeJSONSync('settings.json', settings);
  if (htmlFullscreen) { htmlFullscreen = false; try { win.setFullScreen(false); } catch {} }
  if (cur.glance) closeGlance();
  if (findOpen) closeFind();
  overlay = null;
  ctx.parked = true;
  win.hide();
  const all = cur.side && cur.side.tab ? [...tabs, cur.side.tab] : tabs;
  for (const t of all) {
    if (!t.view) continue;
    try { const h = t.view.webContents.navigationHistory; t.sleepHistory = { entries: h.getAllEntries(), index: h.getActiveIndex() }; } catch {}
    destroyView(t);
  }
  push();
  launchLog('closed: Drift stays running, ready to reopen');
}
// Opening Drift again: the hidden window comes back with what this launch asked for.
function unparkWindow(ctx, req) {
  useWin(ctx);
  ctx.parked = false;
  if (!settings.restoreTabs) {   // like a fresh start: last time's tabs are gone
    tabs = tabs.filter(t => t.pinned); splits = []; ctx.grid = null; activeId = null;
  }
  win.show();
  if (win.isMinimized()) win.restore();
  win.focus();
  const urls = req.urls || [];
  if (urls.length || req.newTab) { urls.forEach(u => createTab(u)); if (req.newTab) createTab(NEWTAB); }
  else {
    const t = activeTab();
    const want = t && inWs(t) ? t : tabs.find(x => !x.pinned && inWs(x));
    if (want) activate(want.id); else createTab(NEWTAB);
  }
  layout(); push(); saveSession();
  launchLog(`reopened -> ${JSON.stringify(urls)}`);
}

const run = (cmd, args) => new Promise((res) => require('child_process').execFile(cmd, args, { windowsHide: true }, (err, out) => res(err ? null : String(out))));

async function registerAsBrowser() {
  if (!isInstalledCopy()) return;
  const exe = process.execPath;
  // Already registered for this copy of Drift? (Checked in the registry itself, not in
  // settings, so it repairs itself if something removed it.)
  const cmdNow = await run('reg', ['query', `HKCU\\Software\\Classes\\${PROGID}\\shell\\open\\command`, '/ve']);
  const want = `"${exe}" --single-argument %1`;
  const reged = await run('reg', ['query', 'HKCU\\Software\\RegisteredApplications', '/v', 'Drift']);
  if (cmdNow && cmdNow.includes(want) && reged) { launchLog(`registered with Windows: yes; open command: ${cmdNow.trim().split('\n').pop().trim()}`); return; }
  const q = (v) => '"' + String(v).replace(/\\/g, '\\\\').replace(/"/g, '\\"') + '"';
  const C = `HKEY_CURRENT_USER\\Software\\Clients\\StartMenuInternet\\Drift`;
  const lines = [
    'Windows Registry Editor Version 5.00', '',
    `[HKEY_CURRENT_USER\\Software\\Classes\\${PROGID}]`, `@=${q('Drift HTML Document')}`, `"AppUserModelId"=${q('com.drift.browser')}`, '',
    `[HKEY_CURRENT_USER\\Software\\Classes\\${PROGID}\\Application]`, `"ApplicationName"=${q('Drift')}`, `"ApplicationIcon"=${q(exe + ',0')}`, `"ApplicationCompany"=${q('Drift')}`, `"AppUserModelId"=${q('com.drift.browser')}`, '',
    `[HKEY_CURRENT_USER\\Software\\Classes\\${PROGID}\\DefaultIcon]`, `@=${q(exe + ',0')}`, '',
    // --single-argument: everything after it is one link, so a crafted link can't add options.
    `[HKEY_CURRENT_USER\\Software\\Classes\\${PROGID}\\shell\\open\\command]`, `@=${q(want)}`, '',
    `[${C}]`, `@=${q('Drift')}`, '',
    `[${C}\\Capabilities]`, `"ApplicationName"=${q('Drift')}`, `"ApplicationDescription"=${q('A lightweight, private browser')}`, `"ApplicationIcon"=${q(exe + ',0')}`, '',
    `[${C}\\Capabilities\\FileAssociations]`, ...FILE_TYPES.map(t => `${q(t)}=${q(PROGID)}`), '',
    `[${C}\\Capabilities\\URLAssociations]`, `"http"=${q(PROGID)}`, `"https"=${q(PROGID)}`, '',
    `[${C}\\Capabilities\\StartMenu]`, `"StartMenuInternet"=${q('Drift')}`, '',
    `[${C}\\DefaultIcon]`, `@=${q(exe + ',0')}`, '',
    `[${C}\\shell\\open\\command]`, `@=${q('"' + exe + '"')}`, '',
    `[HKEY_CURRENT_USER\\Software\\RegisteredApplications]`, `"Drift"=${q('Software\\Clients\\StartMenuInternet\\Drift\\Capabilities')}`, '',
    ...FILE_TYPES.flatMap(t => [`[HKEY_CURRENT_USER\\Software\\Classes\\${t}\\OpenWithProgids]`, `${q(PROGID)}=""`, '']),
  ];
  const regFile = file('drift-browser.reg');
  try {
    await fs.promises.writeFile(regFile, '﻿' + lines.join('\r\n') + '\r\n', 'utf16le');
    const ok = await run('reg', ['import', regFile]);
    console.log('[default browser] registration', ok !== null ? 'done' : 'failed');
    const check = await run('reg', ['query', `HKCU\\Software\\Classes\\${PROGID}\\shell\\open\\command`, '/ve']);
    launchLog(`registered with Windows: ${ok !== null ? 'ok' : 'FAILED'}; open command now: ${(check || 'missing').trim().split('\n').pop().trim()}`);
  } finally { fs.promises.unlink(regFile).catch(() => {}); }
  checkDefaultBrowser();
}

// Is Drift the browser Windows uses for web links? (The user's choice, read from Windows.)
let defaultBrowser = 'unknown';   // 'yes' | 'no' | 'unknown' (not Windows, or a portable copy)
async function checkDefaultBrowser() {
  if (!isInstalledCopy()) { defaultBrowser = 'unknown'; return; }
  const out = await run('reg', ['query', 'HKCU\\Software\\Microsoft\\Windows\\Shell\\Associations\\UrlAssociations\\https\\UserChoice', '/v', 'ProgId']);
  const next = out && out.includes(PROGID) ? 'yes' : 'no';
  if (next !== defaultBrowser) { defaultBrowser = next; push(); }
}
function openDefaultAppsSettings() {
  // Windows 11 opens Drift's own page; Windows 10 shows the Default apps list.
  shell.openExternal('ms-settings:defaultapps?registeredAppUser=Drift').catch(() => shell.openExternal('ms-settings:defaultapps'));
}

// Links and files Windows (or another app) hands Drift on its command line. Registered as
// `Drift.exe --single-argument %1`: Chromium already keeps everything after that marker as one
// argument, so a crafted link can't add options. By the time Drift sees the list, Electron's
// own startup switches may sit between the marker and the file, so look at each argument
// rather than at what follows the marker.
// A short record of launches and hand-offs (logs\launch.log), for when opening files or links
// from Windows doesn't work.
function launchLog(line) {
  try {
    const dir = path.join(app.getPath('userData'), 'logs'), f = path.join(dir, 'launch.log');
    fs.promises.mkdir(dir, { recursive: true })
      .then(() => fs.promises.stat(f).then(st => st.size > 100000 ? fs.promises.rename(f, f + '.old') : null).catch(() => null))
      .then(() => fs.promises.appendFile(f, `${new Date().toISOString()} ${app.getVersion()} ${line}\n`)).catch(() => {});
  } catch {}
}

// Opening files from this computer: Ctrl+O, or files dropped on the sidebar or toolbar.
const fileUrl = (p) => require('url').pathToFileURL(p).href;
async function openFileDialog() {
  const dlgCtx = cur;
  const r = await dialog.showOpenDialog(win, { title: 'Open file', properties: ['openFile', 'multiSelections'], filters: [
    { name: 'Web pages', extensions: ['html', 'htm', 'shtml', 'xhtml', 'xht', 'mhtml', 'mht', 'svg'] },
    { name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'avif', 'bmp', 'ico', 'svg'] },
    { name: 'PDF', extensions: ['pdf'] },
    { name: 'Text', extensions: ['txt', 'json', 'xml', 'md', 'css', 'js', 'csv', 'log'] },
    { name: 'All files', extensions: ['*'] },
  ] });
  if (r.canceled || !r.filePaths.length) return; if (!windows.includes(dlgCtx)) return; useWin(dlgCtx);
  openFiles(r.filePaths);
}
function openFiles(paths) {
  for (const p of paths) {
    try { if (typeof p === 'string' && path.isAbsolute(p) && fs.statSync(p).isFile()) createTab(fileUrl(p)); } catch {}
  }
}

function setupPageIPC() {
  // A link the user is about to click (page-preload.js): connect to its site early.
  // Pop-up blocker: what a click or key press in the page landed on (see popupVerdict).
  ipcMain.on('drift-motion', (e) => { e.returnValue = settings.motion !== false; });   // pages ask before a small animation (picture in picture)
  ipcMain.on('drift-act', (e, interactive, link) => {
    if (e.senderFrame !== e.sender.mainFrame || ctxOfUi(e.sender)) return;
    e.sender.__pre = { t: Date.now(), interactive: !!interactive, link: typeof link === 'string' && /^https?:/i.test(link) ? link.slice(0, 2048) : '' };
  });
  ipcMain.on('drift-glance', (e, href) => {
    const t = wcToTab.get(e.sender.id);
    if (!t || e.senderFrame !== e.sender.mainFrame || typeof href !== 'string') return;
    if (!useTab(t)) return;
    openGlance(href, t.glance ? null : t);
  });
  const glanceCtx = (wc) => windows.find(c => c.glance && c.glance.frame.webContents === wc);
  ipcMain.on('glance-close', (e) => { const c = glanceCtx(e.sender); if (c) { useWin(c); closeGlance(); } });
  ipcMain.on('glance-expand', (e) => { const c = glanceCtx(e.sender); if (c) { useWin(c); expandGlance(); } });
  ipcMain.on('drift-preconnect', (e, href) => { if (wcToTab.has(e.sender.id) && typeof href === 'string' && /^https?:\/\//.test(href)) warmOrigin(href); });
  // Synchronous tab lookup for extension background pages only.
  ipcMain.on('drift-tab-for', (e, d) => {
    let out = -1;
    try { if (e.sender.getType() === 'backgroundPage' && d) out = tabIdForRequest(d); } catch {}
    e.returnValue = out;
  });
  const frameUrl = (e) => {
    if (!wcToTab.has(e.sender.id)) return '';
    try { return e.senderFrame ? e.senderFrame.url : ''; } catch { return ''; }
  };
  // Site tweaks: the page script asks which code tweaks are on for its site (main frame only).
  ipcMain.handle('drift-tweaks', (e) => { if (!e.senderFrame || e.senderFrame.parent) return []; const url = frameUrl(e); return /^https:/.test(url) ? tweaksOnFor(url) : []; });
  ipcMain.handle('sb-segments', async (e, vid) => {
    const url = frameUrl(e); if (!siteTweaks.siteOf(url) || siteTweaks.siteOf(url).id !== 'youtube' || !siteTweaks.isOn(settings.tweaks, 'yt.sponsor')) return [];
    return typeof vid === 'string' && /^[\w-]{11}$/.test(vid) ? sponsorSegments(vid) : [];
  });
  ipcMain.on('drift-pagetext', (e, url, text) => {
    if (!pageText || !settings.pageWords || e.senderFrame !== e.sender.mainFrame || typeof url !== 'string' || typeof text !== 'string') return;
    const tab = wcToTab.get(e.sender.id); if (!tab || isPrivateTab(tab) || tab.glance) return;
    if (frameUrl(e) !== url || tab.url !== url || !history.has(url) || pageTextSkip(hostOf(url))) return;
    pageText.add(url, text.slice(0, 20000));
  });
  ipcMain.on('sb-skipped', (e, cat, from) => {
    const tab = wcToTab.get(e.sender.id); if (!tab || typeof from !== 'number') return;
    const c = ctxOfTab(tab), u = c && c.ui; if (!u || u.webContents.isDestroyed()) return;
    u.webContents.send('toast', { text: cat === 'selfpromo' ? 'Skipped self-promotion' : 'Skipped a sponsor segment', icon: 'skip', ms: 4000, action: { sbUndo: { wc: e.sender.id, at: from } } });
  });
  ipcMain.handle('pw-accounts', (e) => {
    const url = frameUrl(e); if (!/^https?:/.test(url)) return [];
    return passwords.forUrl(url).map(x => ({ id: x.id, username: x.username }));
  });
  ipcMain.handle('pw-fill', (e, id) => {
    const url = frameUrl(e); if (!/^https?:/.test(url)) return null;
    const entry = passwords.forUrl(url).find(x => x.id === id);
    if (!entry) return null;
    passwords.markUsed(entry.id);
    return { username: entry.username, password: entry.password };
  });
  ipcMain.on('pw-submitted', (e, data) => {
    const url = frameUrl(e); if (!/^https?:/.test(url) || !data || !data.password) return;
    if (pendingLogin) clearTimeout(pendingLogin.timer);
    pendingLogin = { wcId: e.sender.id, url, username: String(data.username || '').slice(0, 500), password: String(data.password).slice(0, 2000) };
    // Ask after the page moves on (successful login); single-page sites get a short grace period.
    pendingLogin.timer = setTimeout(offerSavePassword, 5000);
  });
  // Saved forms. The list a page gets holds only what the picker shows; the entry itself is
  // handed over only after you click it, and only to a secure page (or this PC's own pages).
  const formPage = (url) => /^https:/.test(url) || /^http:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?\//.test(url);
  ipcMain.handle('af-list', (e) => {
    const url = frameUrl(e); if (!formPage(url) || !settings.offerForms || !autofill) return { items: [], motion: false };
    return { items: autofill.sorted().map(x => ({ id: x.id, label: Autofill.label(x), sub: Autofill.summary(x) })), motion: settings.motion !== false };
  });
  ipcMain.handle('af-fill', (e, id) => {
    const url = frameUrl(e); if (!formPage(url) || !settings.offerForms || !autofill) return null;
    const x = autofill.get(String(id)); if (!x) return null;
    autofill.markUsed(x.id);
    const { id: _i, created: _c, updated: _u, used: _d, ...fields } = x;
    return fields;
  });
  ipcMain.on('af-submitted', (e, data) => {
    const url = frameUrl(e); if (!formPage(url) || !data || typeof data !== 'object' || !autofill) return;
    const tab = wcToTab.get(e.sender.id); if (!tab || isPrivateTab(tab)) return;   // nothing is kept from private windows
    if (!settings.offerSaveForms) return;
    const fields = {}; for (const k of Object.keys(data).slice(0, 20)) if (typeof data[k] === 'string') fields[k] = data[k].slice(0, 200);
    if (!fields.street) return;
    if (pendingForm) clearTimeout(pendingForm.timer);
    pendingForm = { wcId: e.sender.id, url, fields };
    pendingForm.timer = setTimeout(offerSaveForm, 4000);
  });
  ipcMain.on('af-manage', (e) => {
    const tab = wcToTab.get(e.sender.id); if (!tab) return;
    const c = ctxOfTab(tab), u = c && c.ui; if (!u || u.webContents.isDestroyed()) return;
    u.webContents.send('panel', 'forms');
  });
}

// ---------------------------------------------------------------------------
// Auto-update from GitHub Releases (installed builds only)
// ---------------------------------------------------------------------------

let updateState = { status: 'idle', version: '' };   // idle | checking | downloading | ready | none | error
// Updates leave a short record (logs\updates.log): when Drift looked, what it found.
let maybeCheckUpdates = () => {};
function updLog(line) {
  const f = path.join(file('logs'), 'updates.log');
  fs.promises.mkdir(file('logs'), { recursive: true })
    .then(() => fs.promises.stat(f).then(st => st.size > 100000 ? fs.promises.rename(f, f + '.old') : null).catch(() => null))
    .then(() => fs.promises.appendFile(f, `${new Date().toISOString()} ${app.getVersion()} ${line}\n`)).catch(() => {});
}
function setupUpdates() {
  if (!app.isPackaged) return;
  let autoUpdater;
  try { ({ autoUpdater } = require('electron-updater')); } catch (e) { console.error('[update]', e.message); return; }
  // The portable zip can't update itself; only the installed version does.
  if (process.platform === 'win32' && !fs.existsSync(path.join(path.dirname(process.execPath), 'Uninstall Drift.exe'))) {
    updateState = { status: 'portable', version: '' }; return;
  }
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  const set = (status, version = updateState.version, extra = {}) => { updateState = { status, version, ...extra }; push(); };
  autoUpdater.on('checking-for-update', () => set('checking'));
  autoUpdater.on('update-available', (i) => { updLog('available ' + i.version); set('downloading', i.version, { percent: 0 }); });
  autoUpdater.on('download-progress', (p) => {
    const percent = Math.floor(p.percent || 0);
    if (updateState.status === 'downloading' && percent !== updateState.percent) set('downloading', updateState.version, { percent });
  });
  autoUpdater.on('update-not-available', () => { updLog('up to date'); set('none', '', { checkedAt: Date.now() }); });
  autoUpdater.on('error', (e) => {
    const msg = String((e && e.message) || '');
    console.error('[update]', msg);
    updLog('error ' + msg.slice(0, 300));
    // Short reason for Settings; the full message is in the console.
    const why = /ENOTFOUND|ECONNRESET|ETIMEDOUT|net::ERR/i.test(msg) ? 'no connection to GitHub' : /404|latest\.yml/i.test(msg) ? 'release not found' : /signature|sha512|checksum/i.test(msg) ? 'download was damaged' : 'unexpected error';
    set('error', updateState.version, { why });
  });
  autoUpdater.on('update-downloaded', (i) => {
    updLog('downloaded ' + i.version);
    set('ready', i.version);
    sendAll('toast', { text: `Drift ${i.version} is ready — it installs when you restart`, icon: 'download', action: { label: 'Restart', update: true } });
  });
  // When to look for a new version (each look is one small request for latest.yml): shortly
  // after starting, every 30 minutes, and when you come back to Drift after 10+ minutes away.
  let lastCheck = 0;
  const check = () => { lastCheck = Date.now(); updLog('check'); autoUpdater.checkForUpdates().catch((e) => updLog('check failed ' + (e && e.message))); };
  setTimeout(check, 8000);
  setInterval(() => { if (!['downloading', 'ready'].includes(updateState.status)) check(); }, 30 * 60 * 1000);
  maybeCheckUpdates = () => { if (Date.now() - lastCheck > 10 * 60 * 1000 && !['checking', 'downloading', 'ready'].includes(updateState.status)) check(); };
  ipcMain.on('update-check', (e) => {
    if (!ctxOfUi(e.sender) || ['checking', 'downloading', 'ready'].includes(updateState.status)) return;
    check();
  });
  // Restart to update: installs silently and reopens Drift with the same tabs.
  ipcMain.on('update-install', (e) => {
    if (!ctxOfUi(e.sender) || updateState.status !== 'ready') return;
    flushSaves();
    writeJSONSync('session.json', sessionSnapshot()); writeJSONSync('settings.json', settings);
    // Quitting from here on: closing the windows one by one must not save a smaller session
    // (with two windows, the update used to reopen only the last one).
    quitting = true;
    setImmediate(() => autoUpdater.quitAndInstall(true, true));
  });
}

// ---------------------------------------------------------------------------
// IPC from the sidebar UI
// ---------------------------------------------------------------------------

function setupIPC() {
  // Messages from a window's sidebar UI run as that window.
  const on = (ch, fn) => ipcMain.on(ch, (e, ...a) => { const c = ctxOfUi(e.sender); if (!c) return; useWin(c); fn(...a); });
  on('preconnect', (target) => warmOrigin(target));
  const handle = (ch, fn) => ipcMain.handle(ch, (e, ...a) => { const c = ctxOfUi(e.sender); if (!c) return null; useWin(c); return fn(...a); });

  on('ready', () => { resetSent(cur); push(); layout(); sendBookmarks(); sendTidied(); });
  on('tidy-restore', (ids, open) => restoreTidied(Array.isArray(ids) ? ids.map(String) : [String(ids)], open !== false));
  on('tidy-forget', (ids) => forgetTidied(ids === 'all' ? 'all' : (Array.isArray(ids) ? ids : [ids]).map(String)));
  on('tidy-now', () => tidyOldTabs(true));
  on('activate', (id, noFocus) => activate(id, { noFocus: !!noFocus }));
  on('focus-page', () => { if (!overlay) focusPage(); });
  on('close-tab', (id) => closeTab(id));
  on('new-tab', () => newTabAction());
  on('home-tab', () => createTab(NEWTAB));
  on('side-toggle', () => setSidePanel(!(cur.side && cur.side.open)));
  on('side-set', (url) => setSidePanel(true, url));
  on('side-close', () => setSidePanel(false));
  on('ai-toggle', () => openAI());
  // Choosing another site: the page steps aside so the site box (drawn by the UI) shows.
  on('side-edit', (on) => { if (!cur.side || !cur.side.open) return; cur.side.editing = !!on && !!cur.side.tab; layout(); push(); });
  on('side-nav', (what) => {
    const t = cur.side && cur.side.tab; const wc = t && t.view ? t.view.webContents : null; if (!wc) return;
    if (what === 'back' && wc.navigationHistory.canGoBack()) wc.navigationHistory.goBack();
    if (what === 'reload') wc.reload();
    if (what === 'home' && settings.sidePanel.url) loadIn(wc, settings.sidePanel.url);
  });
  // Move the panel's page into a tab of its own (and close the panel).
  on('side-to-tab', () => { const t = cur.side && cur.side.tab; if (!t) return; const url = t.url; setSidePanel(false); createTab(url); });
  on('side-width', (px, done) => {
    const [w] = win.getContentSize();
    settings.sidePanel.width = Math.round(Math.max(260, Math.min(Number(px) || 380, (w - sidebarLeft()) * 0.6)));
    layout(); if (done) { saveSettings(); setOverlay(null); }
  });
  on('side-resize-start', () => setOverlay('sideresize', true));
  on('tab-menu', (id) => tabContextMenu(id));
  on('move-tab', (id, idx, pinned, folder) => moveTab(id, idx, pinned, folder));
  on('folder-menu', (fid) => folderMenu(fid));
  on('folder-toggle', (fid) => { const f = folderOf(fid); if (f) editFolder(fid, { collapsed: !f.collapsed }); });
  on('folder-edit', (fid, name, color) => editFolder(fid, { name, color }));
  on('folder-new-tab', (fid) => newTabInFolder(fid));
  on('ws-switch', (id) => switchWs(id));
  on('ws-add', (name, icon) => addWorkspace(name, icon));
  on('ws-edit', (id, name, icon) => editWorkspace(id, name, icon));
  on('ws-delete', (id) => deleteWorkspace(id));
  on('ws-menu', (id) => {
    const w = settings.wsList.find(x => x.id === id); if (!w) return;
    popupMenu([
      { label: 'Rename / change icon…', click: () => ui.webContents.send('ws-edit', w) },
      { label: 'Delete workspace', enabled: settings.wsList.length > 1, click: () => deleteWorkspace(id) },
    ]);
  });
  // The pointer rests on a tab in the sidebar (or left): show or hide its preview card. The
  // first card waits a moment; moving along the list then updates it straight away.
  on('tab-hover', (id, r) => {
    clearTimeout(cur.hoverTimer);
    if (id == null || !r) { cur.hoverTimer = setTimeout(inThisWin(hideHover), 60); return; }
    cur.hoverTimer = setTimeout(inThisWin(() => showHover(id, r)), cur.hoverShown ? 40 : 450);
  });
  // Add to Essentials from the command bar: an address (or what was typed), or an open tab.
  on('ess-add', (what) => {
    setOverlay(null);
    if (what && typeof what === 'object' && what.tabId) { const t = tabs.find(x => x.id === what.tabId); if (t && !t.pinned) moveTab(t.id, essentials.length, true); return; }
    const text = String(what || '').trim(); if (!text) return;
    let url = toUrl(/^[a-z0-9-]+$/i.test(text) ? text + '.com' : text);
    if (!/^(https?|file):/i.test(url)) return;
    if (essentials.some(e => e.url === url)) return;
    addEssential(url);
  });
  // A tab dragged out of the sidebar (ui.js tab dragging) was let go over the page or outside
  // the window. Decided from where the cursor is: over this window's own sidebar → nothing;
  // otherwise the tab moves to the Drift window there, or into a new window.
  on('tab-drag-end', (id, effect, sidebarRect) => {
    const t = findTab(Number(id)); if (!t) return;
    const src = ctxOfTab(t); if (!src || !src.win || src.win.isDestroyed()) return;
    const p = screen.getCursorScreenPoint();
    const cb = src.win.getContentBounds();
    const x = p.x - cb.x, y = p.y - cb.y;
    const inWin = x >= 0 && y >= 0 && x < cb.width && y < cb.height;
    const inSidebar = sidebarRect && x >= sidebarRect.x && x < sidebarRect.x + sidebarRect.width && y >= sidebarRect.y && y < sidebarRect.y + sidebarRect.height;
    perfNote(`tab drag end: tab ${t.id} effect=${effect} cursor=${p.x},${p.y} window=${cb.x},${cb.y} ${cb.width}x${cb.height} inWindow=${inWin} inSidebar=${!!inSidebar} tabs=${src.tabs.length}`);
    if (inSidebar || inWin && effect !== 'none') return;
    useTab(t);
    perfNote('  -> ' + (inWin ? 'dropped on own page' : 'dropped outside'));
    tabDroppedOutside(t, p.x, p.y);
  });
  on('tab-drag-start', (id) => perfNote(`tab drag start: tab ${id}`));
  on('split-preview', (side) => setSplitPreview(side));
  on('split-drop', (id, side, baseId) => splitDrop(id, side, baseId));
  on('unsplit-tab', (id) => { const sp = splitOf(Number(id)); if (sp) { splits = splits.filter(x => x !== sp); layout(); push(); saveSession(); } });
  on('whats-new', () => createTab('drift://whatsnew/'));
  on('open-history', () => openHistory());
  on('open-files', (paths) => { if (Array.isArray(paths)) openFiles(paths.slice(0, 20)); });
  on('default-browser', () => openDefaultAppsSettings());
  on('new-window', () => newWindow());
  on('toggle-pin', (id) => togglePin(id));
  on('toggle-mute', (id) => toggleMute(id));
  on('tab-volume', (id, v) => setTabVolume(id, v));
  on('navigate', (text, newTab) => { setOverlay(null); navigate(text, newTab); });
  on('switch-to', (id) => {
    setOverlay(null);
    const t = findTab(id); if (!t) return;
    useTab(t); activate(id);
    if (win && !win.isDestroyed()) { if (win.isMinimized()) win.restore(); win.focus(); }
  });
  on('back', () => { const t = activeTab(); t?.view?.webContents.navigationHistory.canGoBack() && t.view.webContents.navigationHistory.goBack(); });
  on('forward', () => { const t = activeTab(); t?.view?.webContents.navigationHistory.canGoForward() && t.view.webContents.navigationHistory.goForward(); });
  on('reload', () => { const t = activeTab(); if (t?.view) t.loading ? t.view.webContents.stop() : t.view.webContents.reload(); });
  on('home', () => navigate(NEWTAB));
  on('overlay', (mode, keepFocus) => setOverlay(mode, !!keepFocus));
  on('find', (text, forward, next) => {
    const t = activeTab(); if (!t?.view) return;
    if (!text) { t.view.webContents.stopFindInPage('clearSelection'); ui.webContents.send('find-result', { active: 0, matches: 0 }); return; }
    t.view.webContents.findInPage(text, { forward, findNext: !next });
  });
  on('find-close', () => closeFind());
  on('toggle-sidebar', () => toggleSidebar());
  on('sidebar-width', (w) => {
    // Dragging the edge in far enough collapses to the icon-only rail; dragging out expands again.
    if (w < 140) { if (!settings.sidebarRail) setSetting('sidebarRail', true); return; }
    settings.sidebarWidth = Math.round(Math.max(200, Math.min(420, w)));
    if (settings.sidebarRail) setSetting('sidebarRail', false); else { forEachWin(() => layout()); saveSettings(); push(); }
  });
  on('site-shields', () => toggleSiteShields());
  on('zoom', (d) => zoom(d));
  on('set', (key, value) => {
    if (!(key in DEFAULT_SETTINGS) || ['permissions', 'bounds', 'shieldsAllow', 'popupAllow', 'wsList', 'hiddenActions', 'pinnedActions', 'hiddenSites', 'unpacked', 'forceDarkOff', 'blockedSites', 'blockSites', 'zoomLevels', 'removedExtensions', 'sidePanel', 'zaps', 'tweaks'].includes(key)) return;
    if (key === 'shields') return setShieldsGlobal(!!value);
    if (key === 'shieldsEngine') return setShieldsEngine(value === 'builtin' ? 'builtin' : 'ubo');
    // Look settings: only known values.
    if (key === 'pageStyle' && !['flush', 'floating'].includes(value)) return;
    if (key === 'corners') { value = Math.round(Number(value)); if (!(value >= 0 && value <= 20)) return; }
    if (key === 'uiFont' && !['default', 'bahnschrift', 'verdana', 'georgia', 'cascadia', 'trebuchet'].includes(value)) return;
    if (key === 'tabSize' && !['compact', 'normal', 'roomy'].includes(value)) return;
    if (key === 'scrollbars' && !['drift', 'hidden', 'system'].includes(value)) return;
    if (key === 'mica') value = !!value;
    if (key === 'startupBoost' || key === 'keepRunning' || key === 'autoTidy' || key === 'pageWords') value = !!value;
    if (key === 'tidyHours') { value = Number(value); if (![12, 24, 72, 168].includes(value)) return; }
    if (key === 'customCss') value = String(value || '').slice(0, 20000);
    if (key === 'pageWords' && !value && pageText) pageText.clear();   // switched off: the words kept so far go too
    if (key === 'palette') {
      if (!PALETTES[value]) return;
      if (PALETTES[value].accent) settings.accent = PALETTES[value].accent;   // a theme comes with its accent (change it after if you like)
      winThemeCache = null;
    }
    setSetting(key, value);
  });
  // No-download sites: one site per line from Settings.
  // Blocked sites: one per line. Pages and frames from them stop right away; everything else
  // (scripts, ads, files they pull in) after a restart (see the startup block).
  on('block-sites', (text) => {
    settings.blockSites = [...new Set(String(text || '').split(/[\s,]+/).map(normalizeBlockHost).filter(Boolean))];
    saveSettings(); push();
  });
  on('relaunch', () => { saveSettings(); app.relaunch(); app.quit(); });
  on('blocked-sites', (text) => {
    const list = [...new Set(String(text || '').split(/[\s,]+/).map(normalizeBlockHost).filter(Boolean))];
    settings.blockedSites = list; saveSettings(); push();
  });
  on('popup-unallow', (host) => { settings.popupAllow = settings.popupAllow.filter(h => h !== host); saveSettings(); push(); });
  on('popup-allow', (id, host) => {
    if (typeof host === 'string' && host && !settings.popupAllow.includes(host)) { settings.popupAllow.push(host); saveSettings(); }
    openBlockedPopup(id); push();
  });
  on('popup-open', (id) => openBlockedPopup(id));
  // "Download anyway" on a download blocked for starting without a click.
  on('dl-allow', (token) => {
    const b = blockedDownloads.get(token); if (!b) return;
    blockedDownloads.delete(token); clearTimeout(b.expire);
    b.register();
    try { b.item.resume(); } catch {}
  });
  on('remove-allow', (host) => { settings.shieldsAllow = settings.shieldsAllow.filter(h => h !== host); saveSettings(); push(); });
  on('clear-data', async () => {
    const r = await askBox(win, { type: 'warning', buttons: ['Clear', 'Cancel'], defaultId: 1, cancelId: 1,
      message: 'Clear browsing data?', detail: 'This removes history, cookies, site data, cache and saved site permissions. You will be signed out of websites.' });
    if (r.response !== 0) return;
    history.clear(); histVer++; topCache = null; writeJSON('history.json', []);
    if (pageText) pageText.clear();
    searches = []; writeJSON('searches.json', []);
    closedTabs = []; remoteSugg.clear();   // nothing to bring back with Ctrl+Shift+T either
    for (const t of allTabs()) if (t.view && /^drift:\/\/(history|newtab)/.test(t.url)) t.view.webContents.reload();
    settings.permissions = {}; saveSettings();
    await session.defaultSession.clearStorageData();
    await session.defaultSession.clearCache();
    push();
  });
  // Backup window dragging: Windows normally drags from the empty top bar itself and Drift
  // never sees the press. When Chromium's map of draggable areas has gone stale, the press
  // reaches the sidebar instead, and it asks for this: follow the cursor until release.
  on('win-drag', (phase) => {
    if (manualDrag) { clearInterval(manualDrag.timer); manualDrag = null; }
    if (phase !== 'start' || !win || win.isDestroyed() || win.isFullScreen()) return;
    const w = win, p0 = screen.getCursorScreenPoint();
    let grabbed = false;
    const start = Date.now();
    manualDrag = { timer: setInterval(() => {
      if (w.isDestroyed() || Date.now() - start > 60000) { clearInterval(manualDrag && manualDrag.timer); manualDrag = null; return; }
      const p = screen.getCursorScreenPoint();
      if (!grabbed) {
        if (Math.abs(p.x - p0.x) < 4 && Math.abs(p.y - p0.y) < 4) return;   // a click, not a drag (yet)
        grabbed = true;
        if (w.isMaximized()) {   // like Windows: restore, keeping the cursor at the same spot across the bar
          const mb = w.getBounds(), rel = Math.min(1, Math.max(0, (p0.x - mb.x) / mb.width));
          w.unmaximize();
          const nb = w.getBounds();
          w.setPosition(Math.round(p0.x - nb.width * rel), Math.round(p0.y - (p0.y - mb.y)));
        }
        const b = w.getBounds(); manualDrag.dx = p0.x - b.x; manualDrag.dy = p0.y - b.y;
      }
      w.setPosition(Math.round(p.x - manualDrag.dx), Math.round(p.y - manualDrag.dy));
    }, 8) };
  });
  on('win', (action) => {
    if (action === 'min') win.minimize();
    else if (action === 'max') win.isMaximized() ? win.unmaximize() : win.maximize();
    else if (action === 'close') win.close();
    else if (action === 'closemenu') popupMenu([{ label: 'Close window', click: () => win.close() }, { type: 'separator' }, { label: 'Quit Drift', accelerator: 'Ctrl+Shift+Q', click: () => app.quit() }]);
  });
  on('open-download', (id) => { const d = downloads.find(x => x.id === id); if (d && !(d.missing = !fs.existsSync(d.path))) shell.openPath(d.path); else push(); });
  on('show-download', (id) => { const d = downloads.find(x => x.id === id); if (d) shell.showItemInFolder(d.path); });
  on('toast-float', (t) => { if (t && typeof t.html === 'string') showFloatingToast(t); });
  on('toast-hide', () => hideFloatingToast());
  const ctxOfToast = (wc) => { saveCtx(); return windows.find(c => c.toastView && c.toastView.webContents === wc) || null; };
  ipcMain.on('toast-size', (e, w, h) => {
    const c = ctxOfToast(e.sender); if (!c) return; useWin(c);
    toastSize = { w: Math.round(Math.max(120, Math.min(560, w))), h: Math.round(Math.max(40, Math.min(200, h))) };
    placeToast();
    if (!toastShown) { toastShown = true; win.contentView.addChildView(toastView); }
  });
  ipcMain.on('toast-act', (e, i) => {
    const c = ctxOfToast(e.sender); if (!c) return; useWin(c);
    if (ui && !ui.webContents.isDestroyed()) ui.webContents.send('toast-action', { token: toastToken, index: Number(i) });
    hideFloatingToast();
  });
  on('downloads-seen', () => {
    let changed = false; for (const d of downloads) if (!d.seen && d.state !== 'progressing') { d.seen = true; changed = true; }
    if (changed) push();
    checkDownloadFiles().then((c) => { if (c) push(); });
  });
  // Download it again (cancelled, failed, or deleted since).
  on('retry-download', (id) => {
    const i = downloads.findIndex(x => x.id === id); if (i < 0) return;
    const d = downloads[i]; if (d.state === 'progressing' || !/^https?:/i.test(d.url || '')) return;
    downloads.splice(i, 1); saveDownloads();
    const t = activeTab(); const wc = t && t.view ? t.view.webContents : null;
    if (wc) { wc.__driftDl = Date.now(); wc.downloadURL(d.url); } else session.defaultSession.downloadURL(d.url);
    push();
  });
  on('remove-download', (id) => { const i = downloads.findIndex(x => x.id === id && x.state !== 'progressing'); if (i >= 0) { downloads.splice(i, 1); saveDownloads(); push(); } });
  on('cancel-download', (id) => { const d = downloads.find(x => x.id === id); if (d && d.item) d.item.cancel(); });
  on('clear-downloads', () => { for (let i = downloads.length - 1; i >= 0; i--) if (downloads[i].state !== 'progressing') downloads.splice(i, 1); saveDownloads(); push(); });
  // Drag a finished download out of the list (into a folder, an email, another app).
  let dragIcon = null;
  ipcMain.on('dl-drag', (e, id) => {
    if (!ctxOfUi(e.sender)) return;
    const d = downloads.find(x => x.id === id); if (!d || d.state !== 'completed' || !fs.existsSync(d.path)) return;
    if (!dragIcon) { try { dragIcon = nativeImage.createFromPath(path.join(__dirname, '..', 'build', 'icon.png')).resize({ width: 32, height: 32 }); } catch {} }
    try { e.sender.startDrag({ file: d.path, icon: dragIcon && !dragIcon.isEmpty() ? dragIcon : nativeImage.createEmpty() }); } catch (err) { console.error('[downloads] drag', err.message); }
  });
  on('open-downloads-folder', () => shell.openPath(app.getPath('downloads')));
  on('devtools-ui', () => ui.webContents.openDevTools({ mode: 'detach' }));
  handle('suggest', (q) => suggest(q));
  handle('suggest-remote', (q) => suggestRemote(q));
  on('ext-list', () => sendExtensions());
  on('ext-remove', (id) => removeExtension(id));
  on('ext-options', (id) => { const e = listExtensions().find(x => x.id === id); if (e && e.options) createTab(e.options); });
  on('ext-visible', (id, pinned) => {
    settings.pinnedActions = settings.pinnedActions.filter(x => x !== id);
    if (pinned) settings.pinnedActions.push(id);
    saveSettings(); sendExtensions();
  });
  on('ext-store', () => createTab('https://chromewebstore.google.com/category/extensions'));
  on('tw-check', () => require('./twcheck.js').run({ parent: win, ua: chromeUA(),
    preload: path.join(__dirname, 'page-preload.js'), applyIdentity: (wc) => applyIdentity(wc),
    // The fix when only your profile fails: what Twitch stored, and the cache.
    clearTwitch: async () => {
      for (const o of ['https://www.twitch.tv', 'https://twitch.tv', 'https://passport.twitch.tv', 'https://gql.twitch.tv']) await clearSiteData(o);
      await session.defaultSession.clearCache().catch(() => {});
      for (const t of allTabs()) if (t.view && /(^|\.)twitch\.tv$/.test(hostOf(t.url))) t.view.webContents.reload();
    },
  }));
  on('ext-unpacked', () => loadUnpacked());
  on('force-dark-site', () => toggleForceDarkSite());
  // The address bar's download button: block or allow downloads on this site (the No-download
  // sites list in Settings → Privacy).
  on('toggle-nodl-site', () => {
    const t = activeTab(); if (!t || !/^https?:/i.test(t.url)) return;
    const h = normalizeBlockHost(t.url); if (!h) return;
    const list = settings.blockedSites || [];
    // Allowing: drop the entry that covers this site (it may be a parent domain).
    const covering = list.filter(b => { const host = new URL(t.url).hostname.toLowerCase(); return host === b || host.endsWith('.' + b); });
    settings.blockedSites = covering.length ? list.filter(b => !covering.includes(b)) : [...list, h];
    saveSettings();
    if (ui && !ui.webContents.isDestroyed()) ui.webContents.send('toast', { text: covering.length ? `Downloads allowed on ${covering.join(', ')}` : `Downloads blocked on ${h}`, icon: covering.length ? 'download' : 'shield', ms: 3000 });
    push();
  });
  on('split-menu', (x, y) => splitMenu(x, y));
  on('split-ratio', (r) => { const sp = splitOf(activeId); if (!sp) return; sp.ratio = Math.max(0.15, Math.min(0.85, Number(r) || 0.5)); layout(); saveSession(); });
  on('unsplit', () => unsplit());
  on('wp-choose', () => chooseWallpaper());
  on('wp-desktop', () => { const p = desktopWallpaperPath(); if (p) { try { useWallpaperFile(p, '.jpg'); } catch (e) { console.error(e.message); } } });
  on('undark', (host) => {
    settings.forceDarkOff = settings.forceDarkOff.filter(h => h !== host); saveSettings();
    for (const x of allTabs()) if (x.view && hostOf(x.url) === host && wantsDark(x.url) !== !!x.dark) { useTab(x); rebuildView(x); }
    push();
  });
  // bookmarks
  on('bm-list', () => sendBookmarks());
  on('bm-toggle', () => toggleBookmarkActive());
  on('bm-open', (id, newTab) => { const h = bookmarks.find(id); if (h) openBookmark(h.item, newTab, false); });
  handle('site-info', () => siteInfo());
  on('site-perm', (origin, perm, value) => {
    if (!ASK[perm] || typeof origin !== 'string') return;
    const key = `${origin}|${perm}`, store = permStore();
    if (value === 'allow') store[key] = true;
    else if (value === 'block') store[key] = false;
    else delete store[key];
    if (store === settings.permissions) saveSettings();
  });
  on('ask-reply', (id, response, checked) => answerAsk(Number(id), Number(response), checked));
  on('reload-tab', (id) => { const t = findTab(Number(id)); if (t && t.view && !t.view.webContents.isDestroyed()) { t.crashed = false; t.view.webContents.reload(); } });
  // A frozen page can't answer a normal reload: end its process, then it loads again.
  on('hang-reload', (id) => { const t = findTab(Number(id)); if (!t || !t.view || t.view.webContents.isDestroyed()) return; t.__hangReload = true; try { t.view.webContents.forcefullyCrashRenderer(); } catch { t.__hangReload = false; t.view.webContents.reload(); } });
  on('shot-show', (key) => { const f = shots.get(key); if (f) shell.showItemInFolder(f); });
  on('reader', () => openReader(activeTab()));
  on('qr-page', () => showQr(activeTab()));
  // Casting (the cast popover).
  on('cast-scan', () => castScan());
  on('cast-to', (devId) => { if (typeof devId === 'string') castTo(devId, activeTab()); });
  on('cast-cmd', (cmd, val) => { if (typeof cmd === 'string') castCmd(cmd, val); });
  on('cast-sync', () => sendCast());
  on('cast-tab', () => { const t = castSt.s && findTab(castSt.s.tabId); if (t) { const c = ctxOfTab(t); if (c) { useWin(c); activate(t.id); c.win.focus(); } } });
  // Show everything you hid on this site again.
  on('tweak-set', (id, on) => setTweak(String(id), on));
  on('sb-undo', (wcId, at) => { const w = webContents.fromId(Number(wcId)); if (w && !w.isDestroyed() && wcToTab.has(w.id) && typeof at === 'number') w.send('sb-undo', at); });
  on('zap-undo', (host, sels) => {
    if (typeof host !== 'string' || !Array.isArray(sels) || !settings.zaps[host]) return;
    settings.zaps[host] = settings.zaps[host].filter(x => !sels.includes(x));
    if (!settings.zaps[host].length) delete settings.zaps[host];
    // Pages where these were just hidden with "Hide this item" get them back in place; any other
    // page of the site reloads to drop the saved hiding.
    const back = (t) => {
      const wc = t.view.webContents, keys = wc.__zapKeys;
      if (!keys || !sels.every(x => keys.has(x))) return Promise.resolve(false);
      for (const x of sels) { wc.removeInsertedCSS(keys.get(x)).catch(() => {}); keys.delete(x); }
      return wc.executeJavaScriptInIsolatedWorld(1999, [{ code: zapperCode.unhide(sels) }], true).then(ok => ok === true, () => false);
    };
    saveSettings();
    for (const t of allTabs()) {
      if (!t.view || zapHost(t.url) !== host) continue;
      const wc = t.view.webContents;
      back(t).then((ok) => { if (!ok && !wc.isDestroyed() && wc.__zapApplied && sels.some(x => wc.__zapApplied.has(x))) wc.reload(); });
    }
  });
  on('zap-clear', (origin) => {
    const host = zapHost(origin); if (!host || !settings.zaps[host]) return;
    delete settings.zaps[host]; saveSettings();
    for (const t of allTabs()) if (t.view && zapHost(t.url) === host) t.view.webContents.reload();
  });
  handle('site-clear', async (origin) => { const t = activeTab(); const ok = await clearSiteData(origin, t && t.view ? t.view.webContents.session : undefined); if (ok && t && t.view && !t.view.webContents.isDestroyed()) t.view.webContents.reload(); return ok; });
  on('bm-open-background', (id) => { const h = bookmarks.find(id); if (h) openBookmark(h.item, true, true); });
  on('bm-menu', (id) => bookmarkContextMenu(id));
  on('bm-bar-menu', () => {
    const t = activeTab();
    popupMenu([
      { label: 'Add current page', enabled: !!t && !isInternal(t.url), click: () => toggleBookmarkActive() },
      { label: 'Add folder…', click: () => ui.webContents.send('bm-edit', { id: null, type: 'folder', title: '', url: '' }) },
      { type: 'separator' },
      { label: 'Hide bookmarks bar', click: () => setSetting('bookmarksBar', false) },
    ]);
  });
  on('bm-folder', (id, x, y) => {
    const h = bookmarks.find(id); if (!h) return;
    popupMenu(bookmarkMenuItems([h.item])[0].submenu, { x: Math.round(x), y: Math.round(y) });
  });
  on('bm-overflow', (ids, x, y) => {
    const items = ids.map(id => bookmarks.find(id)).filter(Boolean).map(h => h.item);
    if (items.length) popupMenu(bookmarkMenuItems(items), { x: Math.round(x), y: Math.round(y) });
  });
  on('bm-move', (id, idx) => { bookmarks.move(id, idx); sendBookmarks(); });
  on('bm-move-into', (id, folderId) => { if (bookmarks.moveInto(id, folderId)) sendBookmarks(); });
  on('bm-add-tab-into', (tabId, folderId) => {
    const t = tabs.find(x => x.id === tabId); if (!t || isInternal(t.url)) return;
    if (bookmarks.addToFolder({ title: t.title || hostOf(t.url), url: t.url, icon: t.favicon }, folderId)) sendBookmarks();
  });
  on('bm-add-tab', (tabId, idx) => {
    const t = tabs.find(x => x.id === tabId); if (!t || isInternal(t.url)) return;
    bookmarks.add({ title: t.title || hostOf(t.url), url: t.url, icon: t.favicon }, idx); sendBookmarks();
  });
  on('bm-save', (id, fields) => {
    if (id) bookmarks.update(id, { title: String(fields.title || ''), url: fields.url ? toUrl(fields.url) : undefined });
    else if (fields.type === 'folder') bookmarks.add({ type: 'folder', title: String(fields.title || 'New folder') });
    else if (fields.url) bookmarks.add({ title: String(fields.title || ''), url: toUrl(fields.url) });
    sendBookmarks();
  });
  on('bm-delete', (id) => { bookmarks.remove(id); sendBookmarks(); });
  on('bm-import', (source) => importBookmarksFrom(source));
  on('bm-export', () => exportBookmarks());
  handle('bm-sources', () => chromiumProfiles().map(p => p.name));
  // passwords
  on('pw-list', () => sendPasswords());
  handle('pw-reveal', (id) => { const e = passwords.get(id); return e ? e.password : ''; });
  on('pw-copy', (id, what) => {
    const e = passwords.get(id); if (!e) return;
    clipboard.writeText(what === 'username' ? e.username : e.password);
    // Clear a copied password from the clipboard after 30 seconds, like most password managers.
    if (what !== 'username') setTimeout(async () => { if (await readClipboard() === e.password) clipboard.clear(); }, 30000);
  });
  on('pw-delete', async (id) => {
    const e = passwords.get(id); if (!e) return;
    const r = await askBox(win, { type: 'question', buttons: ['Delete', 'Cancel'], defaultId: 0, cancelId: 1,
      message: `Delete the saved password for ${hostOf(e.url)}?`, detail: e.username ? `Username: ${e.username}` : '' });
    if (r.response === 0) { passwords.remove(id); sendPasswords(); }
  });
  on('pw-save', (id, fields) => {
    if (id) passwords.update(id, fields);
    else if (fields.url && fields.password) passwords.upsert({ url: toUrl(fields.url), username: fields.username || '', password: fields.password });
    sendPasswords();
  });
  on('pw-import', () => importPasswords());
  on('pw-export', () => exportPasswords());
  // saved forms
  on('af-list', () => sendForms());
  on('af-save', (id, fields) => {
    if (!fields || typeof fields !== 'object') return;
    if (id) autofill.update(String(id), fields); else autofill.add(fields);
    sendForms();
  });
  handle('af-delete', async (id) => {
    const x = autofill.get(String(id)); if (!x) return false;
    const r = await askBox(win, { type: 'question', buttons: ['Delete', 'Cancel'], defaultId: 0, cancelId: 1,
      message: 'Delete this saved info?', detail: [Autofill.label(x), Autofill.summary(x)].filter(Boolean).join('\n') });
    if (r.response !== 0) return false;
    autofill.remove(x.id); push();
    return true;
  });
  on('af-copy', (id, key) => { const x = autofill.get(String(id)); if (x && typeof x[key] === 'string' && x[key]) clipboard.writeText(x[key]); });
}

// ---------------------------------------------------------------------------
// Window
// ---------------------------------------------------------------------------

// Create a Drift window. opts:
//   snapshot  a saved window (tabs, active tab, splits, bounds) to restore
//   urls      addresses to open
//   bounds    where to put it (defaults: the saved size, offset from the last window)
//   empty     start with no tabs (a tab is about to be moved in)
//   gate      wait for this before loading the first page (startup)
//   onReady   called once its sidebar has loaded
// ---------------------------------------------------------------------------
// Private windows (Ctrl+Shift+N): their own session, so no history, cookies, site data, cache
// or sign-ins carry over either way, and all of it is wiped when the last private window
// closes. Ads are blocked by the built-in blocker (extensions don't run in private windows).
// ---------------------------------------------------------------------------
let privateSes = null, privateBlocker = null;
const privatePerms = {};   // site permission answers, for this private session only
function wipePrivate(ses) {
  return Promise.all([ses.clearStorageData().catch(() => {}), ses.clearCache().catch(() => {}), ses.clearAuthCache().catch(() => {}),
    ses.clearHostResolverCache().catch(() => {}), ses.closeAllConnections ? ses.closeAllConnections().catch(() => {}) : null]);
}
function getPrivateSession() {
  if (privateSes) return privateSes;
  const ses = session.fromPartition('persist:drift-private');
  privateSes = ses;
  ses.__private = true;
  wipePrivate(ses);   // anything left from a crash
  ses.setUserAgent(chromeUA());
  ses.setSpellCheckerLanguages(['en-US']);
  setupPermissions(ses, privatePerms);
  setupCertificates(ses);
  ses.registerPreloadScript({ id: 'drift-page', type: 'frame', filePath: path.join(__dirname, 'page-preload.js') });
  if (driftHandler) ses.protocol.handle('drift', (req) => driftHandler(req, { private: true }));
  setupDownloads(ses);
  ses.webRequest.onBeforeSendHeaders(addHintHeaders);
  // Shields: the built-in blocker, with the same per-site switches.
  (async () => {
    try {
      const { ElectronBlocker } = require('@ghostery/adblocker-electron');
      const b = await ElectronBlocker.fromPrebuiltAdsAndTracking(net.fetch.bind(net), {
        path: file('adblock-engine.bin'), read: (p) => fs.promises.readFile(p), write: (p, buf) => fs.promises.writeFile(p, buf),
      });
      const tabUrlFor = (wcId) => { const t = wcToTab.get(wcId); return t ? t.url : ''; };
      const oReq = b.onBeforeRequest, oHdr = b.onHeadersReceived, oCos = b.onInjectCosmeticFilters;
      b.onBeforeRequest = (d, cb) => (d.webContentsId && !shieldsOnFor(tabUrlFor(d.webContentsId), true)) || d.resourceType === 'mainFrame' ? cb({}) : oReq(d, cb);
      b.onHeadersReceived = (d, cb) => d.webContentsId && !shieldsOnFor(tabUrlFor(d.webContentsId), true) ? cb({}) : oHdr(d, cb);
      b.onInjectCosmeticFilters = (ev, url, msg) => { try { if (!shieldsOnFor(ev.sender.getURL(), true)) return undefined; } catch {} return oCos(ev, url, msg); };
      b.on('request-blocked', (req) => noteBlocked(wcToTab.get(req.tabId)));
      privateBlocker = b;
      if (settings.shields) b.enableBlockingInSession(ses);
    } catch (e) { console.error('[private] shields', e.message); }
  })();
  return ses;
}
const isPrivateTab = (tab) => { const c = tab && ctxOfTab(tab); return !!(c && c.private); };
function newPrivateWindow(urls = []) { return createWindow({ private: true, urls: urls.filter(u => !isInternal(u)) }); }

function createWindow(opts = {}) {
  const ctx = newWinCtx();
  ctx.private = !!opts.private;
  if (ctx.private) getPrivateSession();
  ctx.ws = (lastFocused && lastFocused.ws) || (settings.wsList[0] || {}).id || null;
  windows.push(ctx);
  zOrder.unshift(ctx);
  useWin(ctx);
  lastFocused = ctx;
  const W = (fn) => (...a) => { if (!windows.includes(ctx)) return; useWin(ctx); return fn(...a); };   // run as this window

  const base = settings.bounds || { width: 1280, height: 820 };
  let b = opts.bounds || (opts.snapshot && opts.snapshot.bounds) || base;
  if (!opts.bounds && !(opts.snapshot && opts.snapshot.bounds) && windows.length > 1) {
    // Cascade new windows so they don't sit exactly on top of each other.
    const n = windows.length - 1;
    b = { ...base, x: (base.x || 80) + 28 * n, y: (base.y || 60) + 28 * n };
  }
  win = new BaseWindow({
    ...b, minWidth: 640, minHeight: 420, frame: false, show: false,
    title: 'Drift', backgroundColor: isDark() ? '#141417' : '#ebebef',
    icon: path.join(__dirname, '..', 'build', 'icon.png'),
  });
  ctx.win = win;
  applyMica(win);
  const wantMax = opts.snapshot ? opts.snapshot.maximized : (windows.length === 1 && settings.maximized && !opts.bounds);
  if (wantMax) win.maximize();

  ui = new WebContentsView({
    webPreferences: { preload: path.join(UI_DIR, 'preload.js'), contextIsolation: true, sandbox: true, nodeIntegration: false },
  });
  ctx.ui = ui;
  ui.setBackgroundColor('#00000000');
  win.contentView.addChildView(ui);
  ui.webContents.loadURL('drift://ui/index.html');
  ui.webContents.on('before-input-event', W((e, input) => {
    // Let normal typing go to the sidebar inputs; only intercept real shortcuts.
    if (handleShortcut(input)) e.preventDefault();
  }));
  ui.webContents.on('did-start-loading', () => resetSent(ctx));
  ui.webContents.on('did-finish-load', () => resetSent(ctx));
  ui.webContents.once('did-finish-load', W(() => {
    ctx.ready = true; layout(); win.show(); push();
    if (extensions) sendExtensionsTo(ctx);
    if (bookmarks) sendBookmarks();
    sendTidied();
    if (opts.onReady) opts.onReady(ctx);
  }));
  ui.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  ui.webContents.on('will-navigate', (e) => e.preventDefault());
  // Right-click in the address bar, find box or a settings field: the usual edit menu.
  ui.webContents.on('context-menu', W((_e, p) => uiEditMenu(p)));

  const saveBounds = debounce(W(() => {
    if (win.isDestroyed()) return;
    settings.maximized = win.isMaximized();
    if (!win.isMaximized() && !win.isFullScreen() && !win.isMinimized()) settings.bounds = win.getBounds();
    saveSettings(); saveSession();
  }), 500);
  win.on('resize', W(() => { layout(); saveBounds(); }));
  win.on('move', saveBounds);
  win.on('maximize', W(() => { layout(); push(); saveBounds(); }));
  win.on('unmaximize', W(() => { layout(); push(); saveBounds(); }));
  win.on('enter-full-screen', W(() => layout()));
  win.on('leave-full-screen', W(() => {
    if (htmlFullscreen) { htmlFullscreen = false; const t = activeTab(); t?.view?.webContents.executeJavaScript('document.fullscreenElement && document.exitFullscreen()').catch(() => {}); }
    layout();
  }));
  win.on('app-command', W((_e, cmd) => {
    const wc = activeTab()?.view?.webContents; if (!wc) return;
    if (cmd === 'browser-backward' && wc.navigationHistory.canGoBack()) wc.navigationHistory.goBack();
    if (cmd === 'browser-forward' && wc.navigationHistory.canGoForward()) wc.navigationHistory.goForward();
  }));
  win.on('blur', W(() => { clearTimeout(cur.hoverTimer); hideHover(); }));
  let lastFocusAt = 0;
  win.on('focus', W(() => {
    lastFocused = ctx;
    const z = zOrder.indexOf(ctx); if (z > 0) { zOrder.splice(z, 1); zOrder.unshift(ctx); }
    // Focus events caused by Drift moving focus itself, or arriving in a rapid burst, are not
    // the user switching windows: don't react to them (that's how a focus loop starts).
    const now = Date.now();
    if (focusingPage || now - lastFocusAt < 500) return;
    // Back from Windows Settings, maybe having picked Drift as the default: check again.
    if (now - lastFocusAt > 5000) { checkDefaultBrowser(); maybeCheckUpdates(); }
    lastFocusAt = now;
    const t = activeTab();
    if (extensions && t && t.view) { try { extensions.selectTab(t.view.webContents); } catch {} }
    if (!overlay) focusPage();
  }));
  // Closing the last window quits Drift and keeps its tabs for next time; closing another
  // window closes its tabs (like Chrome).
  win.on('query-session-end', () => { sessionEnding = true; });
  win.on('session-end', () => { sessionEnding = true; });
  win.on('close', W((e) => {
    // Stay ready (Settings → Tabs & memory): closing the only window hides it instead.
    if (canPark(ctx)) { e.preventDefault(); parkWindow(ctx); return; }
    const normals = windows.filter(w => !w.private);
    if (ctx.private) {
      // The last private window: forget everything it saw.
      if (windows.filter(w => w.private).length === 1 && privateSes) {
        wipePrivate(privateSes);
        for (let i = downloads.length - 1; i >= 0; i--) if (downloads[i].private && downloads[i].state !== 'progressing') downloads.splice(i, 1);
        for (const k of Object.keys(privatePerms)) delete privatePerms[k];
      }
      if (windows.length === 1 && !quitting) writeJSONSync('settings.json', settings);
    }
    // The last normal window (maybe with private ones still open): keep its tabs for next time.
    else if (normals.length === 1 && !quitting) { writeJSONSync('session.json', sessionSnapshot()); writeJSONSync('settings.json', settings); }
    // Another window stays open: this one can come back with Ctrl+Shift+T (like Chrome).
    else if (!quitting && !ctx.closingEmpty && !ctx.private) {
      saveCtx(); const snap = windowSnapshot(ctx);
      if (snap.tabs.length) { closedTabs.push({ window: snap }); if (closedTabs.length > 25) closedTabs.shift(); }
    }
  }));
  win.on('closed', () => { for (const [id, a] of asks) if (a.ctx === ctx) answerAsk(id, -1); closeWindowCtx(ctx); });

  // First pages.
  const snap = opts.snapshot;
  if (snap && snap.tabs && snap.tabs.length) {
    // (Pinned tabs in sessions from before 1.19.1 became Essentials at startup.)
    if (snap.ws && settings.wsList.some(w => w.id === snap.ws)) ctx.ws = snap.ws;
    ctx.folders = (Array.isArray(snap.folders) ? snap.folders : []).filter(f => f && typeof f.id === 'string')
      .map(f => ({ id: f.id, name: String(f.name || 'Folder').slice(0, 40), color: FOLDER_COLORS[f.color] ? f.color : 'blue', collapsed: !!f.collapsed }));
    snap.tabs.filter(t => !t.pinned).forEach((t) => createTab(t.url, { title: t.title, favicon: t.favicon, ws: t.ws, hist: t.hist, lazy: true, activate: false, folder: t.folder || null, used: t.used }));
    if (snap.grid && Array.isArray(snap.grid.tabs)) {
      const ids = snap.grid.tabs.map(i => tabs[i] && !tabs[i].pinned ? tabs[i].id : null).filter(Boolean).slice(0, 4);
      if (ids.length > 1) ctx.grid = { ids, layout: snap.grid.layout === 'focus' ? 'focus' : 'grid', audio: snap.grid.audio === 'all' ? 'all' : 'focus' };
    }
    for (const [i, j, ratio, dir] of snap.splits || []) {
      if (tabs[i] && tabs[j] && !splitOf(tabs[i].id) && !splitOf(tabs[j].id) && !gridOf(tabs[i].id) && !gridOf(tabs[j].id)) splits.push({ a: tabs[i].id, b: tabs[j].id, ratio: ratio || 0.5, dir: dir === 'col' ? 'col' : 'row' });
    }
  }
  syncWinEssentials();
  if (snap && snap.side && /^https?:/i.test(snap.side)) { ctx.side = { open: true, tab: sideTabFor(snap.side) }; }
  const urls = opts.urls || [];
  // Web pages wait for the startup gate (ad blocking ready, identity set); a window that opens
  // on Drift's own new tab page has nothing to wait for.
  const restored = tabs.filter(t => !t.pinned);
  const activeSnapUrl = snap && snap.tabs && snap.tabs.length && restored.length ? restored[Math.min(snap.active || 0, restored.length - 1)].url : '';
  const onlyInternal = !urls.length && (activeSnapUrl ? isInternal(activeSnapUrl) : true);
  // While the first pages wait for the gate, connect to their sites (name lookup, connection,
  // secure handshake), so their first request can go out the moment ad blocking is ready.
  // Only the connection is opened early: nothing is asked of the site before the gate opens.
  if (!onlyInternal && opts.gate) {
    let first = urls.slice(0, 4);
    if (!first.length) {
      const want = restored[Math.min(snap.active || 0, restored.length - 1)];
      const g = ctx.grid && ctx.grid.ids.includes(want.id) ? ctx.grid.ids : null;
      const sp = splits.find(x => x.a === want.id || x.b === want.id);
      first = (g || (sp ? [sp.a, sp.b] : [want.id])).map(id => (tabs.find(t => t.id === id) || {}).url);
    }
    for (const u of first) if (u && /^https?:/i.test(u)) warmOrigin(u);
  }
  ((onlyInternal ? null : opts.gate) || Promise.resolve()).then(W(() => {
    const normal = tabs.filter(t => !t.pinned);
    // Opened with links (from another app): those open in front, and last time's tabs stay
    // asleep until you pick them. Showing the old tab first would load it (and start any video
    // or stream on it) only to put it straight in the background.
    if (snap && snap.tabs && snap.tabs.length && normal.length && !urls.length) {
      const want = normal[Math.min(snap.active || 0, normal.length - 1)];
      activate((inWs(want) ? want : normal.find(inWs) || want).id);
    }
    for (const u of urls) createTab(u);
    if (!tabs.some(t => !t.pinned) && !opts.empty) createTab(NEWTAB);
  }));
  return ctx;
}

// A window was closed: close its tabs and forget it. Quit when it was the last one.
function closeWindowCtx(ctx) {
  const i = windows.indexOf(ctx); if (i < 0) return;
  useWin(ctx);
  for (const t of [...tabs]) { try { destroyView(t); } catch {} }
  if (ctx.glance) { try { destroyView(ctx.glance.tab); } catch {} ctx.glance = null; }
  if (ctx.side && ctx.side.tab) { try { destroyView(ctx.side.tab); } catch {} ctx.side = null; }
  clearTimeout(ctx.glanceFrameIdle); clearTimeout(ctx.hoverIdle); clearTimeout(ctx.hoverTimer);
  if (ctx.hoverView) { try { ctx.hoverView.webContents.close(); } catch {} ctx.hoverView = null; }
  if (ctx.glanceFrame) { try { ctx.glanceFrame.webContents.close(); } catch {} ctx.glanceFrame = null; }
  splits = []; tabs = [];
  clearTimeout(toastTimer); clearTimeout(ctx.toastIdle);
  try { if (toastView) toastView.webContents.close(); } catch {}
  try { if (ui && !ui.webContents.isDestroyed()) ui.webContents.close(); } catch {}
  windows.splice(i, 1);
  const z = zOrder.indexOf(ctx); if (z >= 0) zOrder.splice(z, 1);
  cur = null;
  win = ui = toastView = null; tabs = []; activeId = null; overlay = null;
  if (lastFocused === ctx) lastFocused = windows[windows.length - 1] || null;
  if (!windows.length) { app.quit(); return; }
  useWin(lastFocused || windows[0]);
  if (!quitting) { saveSession(); push(); }
}

// Open a new window (Ctrl+N, the taskbar menu, "Open link in new window").
function newWindow(urls = []) {
  const ctx = createWindow({ urls });
  return ctx;
}

// Move a tab (its page keeps running) into another window, at `index` or the end.
function moveTabToWindow(tab, target, index) {
  const src = ctxOfTab(tab);
  if (!src || !target || src === target || !windows.includes(target)) return;
  if (!!src.private !== !!target.private) return;   // a page can't change sessions
  // Essentials are in every window already: open its page there as a normal tab instead.
  if (tab.pinned) {
    useWin(target); const t = createTab(tab.url, { index }); if (win && !win.isDestroyed()) win.focus();
    useWin(src); unloadEssential(tab); useWin(target); return t;
  }
  useWin(src);
  const wasActive = activeId === tab.id;
  dropLayout(tab.id);
  const i = tabs.indexOf(tab); if (i >= 0) tabs.splice(i, 1);
  if (tab.view) { try { win.contentView.removeChildView(tab.view); } catch {} }
  if (!tabs.length) { src.closingEmpty = true; setImmediate(() => { if (src.win && !src.win.isDestroyed()) src.win.close(); }); }
  else { if (wasActive) activate((tabs[i] || tabs[i - 1] || tabs[0]).id); else layout(); }
  useWin(target);
  tab.wid = target.id;
  if (!tab.pinned && settings.wsList.length) tab.ws = curWs();
  const pinnedCount = tabs.filter(t => t.pinned).length;
  const at = index == null ? tabs.length : Math.max(tab.pinned ? 0 : pinnedCount, Math.min(index, tabs.length));
  tabs.splice(tab.pinned ? Math.min(at, pinnedCount) : at, 0, tab);
  const st = extensions && extensions.ctx && extensions.ctx.store;
  if (st && tab.view) { try { st.tabToWindow.set(tab.view.webContents, win); st.addWindow(win); } catch {} }
  activate(tab.id);
  if (win && !win.isDestroyed()) win.focus();
  push(); saveSession();
}
// Put a tab in a window of its own (near `at`, a screen point, when it was dragged out).
function tabToNewWindow(tab, at) {
  const src = ctxOfTab(tab); if (!src) return;
  useWin(src);
  let b = win.isMaximized() || win.isFullScreen() ? win.getNormalBounds() : win.getBounds();
  if (win.isMaximized()) {   // a maximized window's normal size can be the whole screen too; use a comfortable size
    const wa = screen.getDisplayNearestPoint(at || { x: b.x, y: b.y }).workArea;
    b = { ...b, width: Math.min(b.width, Math.round(wa.width * 0.75)), height: Math.min(b.height, Math.round(wa.height * 0.8)) };
  }
  if (tabs.length === 1) {   // already alone: just move its window there
    if (at) win.setBounds({ ...b, x: Math.round(at.x - 140), y: Math.round(at.y - 20) });
    return;
  }
  const bounds = at ? { x: Math.round(at.x - 140), y: Math.round(at.y - 20), width: b.width, height: b.height }
    : { x: b.x + 32, y: b.y + 32, width: b.width, height: b.height };
  const ctx = createWindow({ bounds, empty: true, private: !!(ctxOfTab(tab) || {}).private });
  moveTabToWindow(tab, ctx);
}
// A tab was dragged out of a window's sidebar and dropped somewhere that isn't a tab list.
function tabDroppedOutside(tab, x, y) {
  const src = ctxOfTab(tab); if (!src) return;
  const inside = (w) => { const b = w.getBounds(); return x >= b.x && x < b.x + b.width && y >= b.y && y < b.y + b.height; };
  // (Dropping onto this window's own page, outside the sidebar, detaches it too —
  // unless it's the window's only tab.)
  if (src.tabs.length <= 1 && src.win && inside(src.win)) return;
  const other = zOrder.find(c => c !== src && c.win && !c.win.isDestroyed() && !c.win.isMinimized() && inside(c.win));   // the one on top there
  if (other && !!other.private === !!src.private) moveTabToWindow(tab, other);
  else tabToNewWindow(tab, { x, y });
}

// ---------------------------------------------------------------------------
// App lifecycle
// ---------------------------------------------------------------------------

// Note: this call replaces any earlier registration, so crx (extension icons) is listed here too.
protocol.registerSchemesAsPrivileged([
  { scheme: 'drift', privileges: { standard: true, secure: true, supportFetchAPI: true, codeCache: true } },   // codeCache: Drift's own pages start faster after the first time
  { scheme: 'crx', privileges: { bypassCSP: true } },
]);
app.userAgentFallback = chromeUA();
app.setName('Drift');
// Every window under one taskbar icon, the same one as Drift's shortcuts (electron-builder's appId).
if (process.platform === 'win32') app.setAppUserModelId('com.drift.browser');
// WebGPU is offered to sites only if turned on in Settings (read here: engine switches have to
// be set before startup). Setting it up for a site made Chromium's graphics process stall for
// seconds on some PCs (an RTX 4090 + AMD system froze ~2.3 s on every Twitch load, whose
// anti-bot script asks for it). Turning off the engine's WebGPU service makes it answer "no
// graphics adapter" at once, as Chrome does on PCs without WebGPU support, without changing
// the page's functions: anti-bot checks (Twitch's, Google sign-in's) treat changed built-in
// functions as a bot and then refuse things like following a channel.
// Your blocked sites (Settings → Privacy): their names don't resolve at all, so no page, player,
// script, ad or file from them (or their subdomains) reaches Drift or its cache. Set at startup.
let BLOCK_AT_START = '[]';   // the list in force since startup (Settings offers a restart when it changed)
{
  let list = [];
  try { list = JSON.parse(fs.readFileSync(path.join(app.getPath('userData'), 'settings.json'), 'utf8')).blockSites || []; } catch {}
  const rules = list.filter(h => typeof h === 'string' && /^[a-z0-9.-]+$/i.test(h)).flatMap(h => [`MAP ${h} ~NOTFOUND`, `MAP *.${h} ~NOTFOUND`]);
  BLOCK_AT_START = JSON.stringify(list);
  if (rules.length) {
    const prev = app.commandLine.getSwitchValue('host-resolver-rules');
    app.commandLine.appendSwitch('host-resolver-rules', [...rules, prev].filter(Boolean).join(', '));   // first match wins: blocks first
  }
}
{
  let gpuOn = false, share = false;
  try { const st = JSON.parse(fs.readFileSync(path.join(app.getPath('userData'), 'settings.json'), 'utf8')); gpuOn = !!st.webgpu; share = !!st.shareProcesses; } catch {}
  // Tabs of the same site in one process: with a dozen tabs of one site, about half the memory.
  if (share) app.commandLine.appendSwitch('process-per-site');
  app.commandLine.appendSwitch('disable-features', ['HardwareMediaKeyHandling', ...(gpuOn ? [] : ['WebGPUService'])].join(','));
}
// Faster downloads: fetch large files over several connections at once (Chromium's parallel
// downloading). Servers that don't support it fall back to a normal single download.
app.commandLine.appendSwitch('enable-features', 'ParallelDownloading:parallel_request_count/6/min_slice_size/1048576/parallel_request_delay/0');

function setupWidevine() {
  if (!components || typeof components.whenReady !== 'function') return Promise.resolve();
  const t0 = Date.now();
  return components.whenReady().then(() => {
    const st = (() => { try { return JSON.stringify(components.status()); } catch { return ''; } })();
    launchLog(`widevine ready in ${Date.now() - t0}ms ${st}`);
  }, (e) => launchLog(`widevine failed: ${e && e.message || e}`));
}

// While Drift is closing (quitting, or restarting to update), pages are torn down while their
// events may still arrive. Errors from those are logged rather than shown as a crash dialog.
process.on('uncaughtException', (e) => {
  if (quitting || /has been destroyed/i.test(e && e.message || '')) { console.error('[main] ignored during teardown:', e && e.stack || e); return; }
  // A request from an extension that went wrong (for example while it was being updated) only
  // affects that extension, which asks again: logged, not shown as a crash.
  if (/electron-chrome-(extensions|web-store)/.test(e && e.stack || '')) { console.error('[ext] error from an extension request:', e && e.stack || e); return; }
  console.error(e);
  try { dialog.showErrorBox('A JavaScript error occurred in the main process', String(e && e.stack || e)); } catch {}
});

// What a launch asked for, worked out by the process Windows started (boot.js, which already
// checked for a running Drift; this is the fallback when main.js is started on its own).
const launchRequest = global.driftLaunch || launchRequestFor(process.argv);
if (!global.driftHasLock && !app.requestSingleInstanceLock(launchRequest)) {
  app.quit();
} else {
  // Drift was launched again (a double-clicked file, a link from another app, the taskbar
  // menu): open what it asked for in the window in use.
  app.on('second-instance', (_e, argv, _cwd, data) => {
    // Windows starting the startup boost copy while Drift is already open: nothing to show.
    if ((data && data.boost) || argv.includes(BOOST_ARG)) { launchLog('startup boost: Drift is already running'); return; }
    const req = data && Array.isArray(data.targets) ? data : { targets: launchTargets(argv), newWindow: argv.includes('--new-window'), newTab: argv.includes('--new-tab'), private: argv.includes('--private') };
    const urls = req.targets.filter(u => typeof u === 'string' && /^(https?|file):/i.test(u)).slice(0, 20);
    launchLog(`hand-off: ${JSON.stringify(argv)} data=${JSON.stringify(data || null)} -> ${JSON.stringify(urls)}`);
    // The startup boost copy, waiting hidden: you just opened Drift, so start it up for real.
    if (boostWaiting) { const go = boostWaiting; boostWaiting = null; go({ targets: urls, newWindow: !!req.newWindow, newTab: !!req.newTab, private: !!req.private }); return; }
    // Drift was closed with Stay ready on: show its window again.
    const parked = windows.find(w => w.parked);
    if (parked && !req.private) { unparkWindow(parked, { urls, newTab: !!req.newTab }); return; }
    if (req.private) { newPrivateWindow(urls); return; }
    if (req.newWindow || !windows.length) { createWindow({ urls }); return; }
    const c = lastFocused || windows[0]; useWin(c);
    if (win.isMinimized()) win.restore();
    win.focus();
    urls.forEach(u => createTab(u));
    if (req.newTab) createTab(NEWTAB);
  });

  app.whenReady().then(async () => {
    PERF('ready');
    if (PERF_ON) {
      setTimeout(() => {
        for (const w of webContents.getAllWebContents()) PERF(`wc ${w.id} ${w.getType()} pid=${w.getOSProcessId()} ${w.getURL().slice(0, 70)}`);
        let tot = 0; for (const m of app.getAppMetrics()) { tot += m.memory.workingSetSize; PERF(`proc ${m.pid} ${m.type} ${(m.memory.workingSetSize/1024).toFixed(0)}MB cpu=${m.cpu.percentCPUUsage.toFixed(1)}`); }
        PERF(`total ${(tot/1024).toFixed(0)}MB`);
      }, 8000);
      app.on('web-contents-created', (_e, w) => { PERF('created wc' + w.id + ' ' + w.getType()); w.on('did-finish-load', () => PERF('loaded wc' + w.id + ' ' + w.getURL().slice(0, 60))); w.once('destroyed', () => PERF('destroyed wc' + w.id)); });
    }
    const hadSettings = fs.existsSync(file('settings.json'));
    settings = { ...DEFAULT_SETTINGS, ...readJSON('settings.json', {}) };
    // The version that ran last time: Drift updated if this one is newer. (Versions before
    // 1.14 didn't record it; anyone with settings already was on 1.13.16 or earlier.)
    const prevVersion = settings.lastVersion || (hadSettings ? '1.13.16' : '');
    const updatedFrom = prevVersion && semverCmp(app.getVersion(), prevVersion) > 0 ? prevVersion : '';
    if (settings.lastVersion !== app.getVersion()) { settings.lastVersion = app.getVersion(); writeJSON('settings.json', settings); }
    nativeTheme.themeSource = settings.theme;
    PERF('settings read'); history = new Map(readJSON('history.json', []).map(h => [h.url, h]));
    searches = readJSON('searches.json', []).filter(x => x && typeof x.q === 'string');
    bookmarks = new Bookmarks(() => readJSON('bookmarks.json', null), (d) => writeJSON('bookmarks.json', d));
    passwords = new Passwords(file('passwords.json'));
    autofill = new Autofill(file('autofill.json'));
    pageText = new PageText(file('pagetext.jsonl'));
    tidied = (readJSON('tidied.json', []) || []).filter(x => x && typeof x.id === 'string' && typeof x.url === 'string').slice(0, TIDY_KEEP);
    // After start-up has settled: tidy tabs that got old while Drift was closed, and drop
    // page words for pages no longer in your history (this also shrinks the file).
    setTimeout(() => tidyOldTabs(), 90000).unref();
    setTimeout(() => { pageText.keepOnly(u => history.has(u)).then(() => { pageText.map = null; }, (e) => console.error('pagetext', e.message)); }, 120000).unref();
    PERF('history, bookmarks, passwords read'); faviconStore = readJSON('favicons.json', {});
    loadDownloads();
    isle.start(() => settings.isle !== false, () => {
      const c = lastFocused || windows[0];
      if (c && c.win && !c.win.isDestroyed()) { if (c.win.isMinimized()) c.win.restore(); c.win.show(); c.win.focus(); }
    });
    loadEssentials();
    PERF('favicons, downloads, essentials read'); Menu.setApplicationMenu(null);
    const ses = session.defaultSession;
    ses.setUserAgent(chromeUA());
    ses.setSpellCheckerLanguages(['en-US']);
    setupProtocol();
    setupPermissions(ses);
    setupCertificates(ses);
    ses.registerPreloadScript({ id: 'drift-page', type: 'frame', filePath: path.join(__dirname, 'page-preload.js') });
    setupDownloads(ses); PERF('session set up');
    setupIPC();
    setupPageIPC();
    // The Windows accent colour changed (Match Windows follows it).
    try { systemPreferences.on('accent-color-changed', () => { winThemeCache = null; if (settings.palette === 'windows') { push(); refreshScrollbars(); } }); } catch {}
    nativeTheme.on('updated', () => {
      push(); refreshNewTabs(); folderMenuIcon = null; prepareBookmarkMenuIcons();
      for (const t of allTabs()) if (t.view && !t.view.webContents.isDestroyed()) t.view.setBackgroundColor(baseFor(t.view.webContents.getURL()));
    });
    // Diagnostic traces from earlier versions (hundreds of MB each) and partial trace files.
    fs.promises.readdir(file('logs')).then(fs_ => { for (const f of fs_) if (/^(freeze-)?trace-\d+\.json$|\.tmp$/.test(f)) fs.promises.unlink(path.join(file('logs'), f)).catch(() => {}); }).catch(() => {});
    // Test profiles the Twitch check in 1.22.8–1.24.1 saved to disk (it no longer does).
    fs.promises.readdir(file('Partitions')).then(ds => { for (const d of ds) if (/^twcheck-/.test(d)) fs.promises.rm(path.join(file('Partitions'), d), { recursive: true, force: true }).catch(() => {}); }).catch(() => {});
    // Temp files from background saves cut off by a crash.
    fs.promises.readdir(userData()).then(fs_ => { for (const f of fs_) if (/\.\d+-\d+\.tmp$/.test(f)) fs.promises.unlink(file(f)).catch(() => {}); }).catch(() => {});
    PERF('setup done');
    await setupExtensions(ses);
    PERF('extensions loaded');
    // uBlock Origin (or the built-in blocker) starts while the window and its UI load; the
    // first page waits for both, so it's filtered and carries the right identity from its
    // first request. Capped so a slow first-run filter download can't hold the window up.
    const shieldsReady = initShields().then(() => PERF('shields ready'));
    // Widevine: installed by Chromium's component updater on first run (~10 MB), then kept up to
    // date by it. Ready almost at once after that; the first page waits for it like for shields.
    const drmReady = setupWidevine();
    setTimeout(applyStartupBoost, 3000);   // keeps Windows' sign-in entry in step with the setting
    setTimeout(() => { for (const h of history.values()) hInfo(h); }, 8000);   // address bar suggestions ready before you type
    // Startup boost: started hidden by Windows at sign-in. Everything above is loading or loaded;
    // the window waits here until you open Drift (that launch is handed to this copy).
    let req = launchRequest;
    if (launchRequest.boost) {
      launchLog('startup boost: waiting in the background');
      req = await new Promise(r => { boostWaiting = r; });
      launchLog(`startup boost: opened -> ${JSON.stringify(req.targets)}`);
    }
    let openGate; startupGate = new Promise(r => { openGate = r; });
    // Reopen every window from last time (older sessions hold one window at the top level).
    const urls = req.targets;
    launchLog(`start: ${JSON.stringify(process.argv)} -> ${JSON.stringify(urls)}`);
    const saved = settings.restoreTabs ? readJSON('session.json', null) : null;
    const snaps = saved ? (Array.isArray(saved.windows) && saved.windows.length ? saved.windows : [saved]).filter(w => w && w.tabs && w.tabs.length) : [];
    const first = createWindow({ snapshot: snaps[0], urls, gate: startupGate });
    for (const w of snaps.slice(1)) createWindow({ snapshot: w, gate: startupGate });
    if (req.newWindow && snaps.length) createWindow({ gate: startupGate });
    else if (req.private) startupGate.then(() => newPrivateWindow());
    else if (req.newTab && !urls.length) startupGate.then(() => { useWin(first); createTab(NEWTAB); });
    // Offer Drift to Windows as a browser (Settings → Default apps), after startup settles.
    setTimeout(() => registerAsBrowser().catch(() => {}), 3000);
    // Just updated: show what changed, in front, once the window is ready.
    if (updatedFrom) startupGate.then(() => { if (!first.win || first.win.isDestroyed()) return; useWin(first); createTab(`drift://whatsnew/?from=${updatedFrom}`); });
    useWin(first);
    PERF('window created');
    const uiReady = new Promise(r => first.ui.webContents.once('did-finish-load', r)).then(() => { setTimeout(prepareBookmarkMenuIcons, 300); return initIdentity(); });
    Promise.race([Promise.all([shieldsReady, uiReady, drmReady]), new Promise(r => setTimeout(r, 2000))]).then(() => { PERF('gate open'); openGate(); });
    setupUpdates();
    updateCompactWatch();
    startPerfLog();
    // Taskbar right-click menu (Windows jump list).
    if (process.platform === 'win32') {
      try {
        app.setUserTasks([
          { program: process.execPath, arguments: '--new-window', iconPath: process.execPath, iconIndex: 0, title: 'New window', description: 'Open a new Drift window' },
          { program: process.execPath, arguments: '--new-tab', iconPath: process.execPath, iconIndex: 0, title: 'New tab', description: 'Open a new tab in Drift' },
          { program: process.execPath, arguments: '--private', iconPath: process.execPath, iconIndex: 0, title: 'New private window', description: 'Browse without keeping history, cookies or site data' },
        ]);
      } catch {}
    }
  });

  app.on('window-all-closed', () => app.quit());
  app.on('before-quit', () => {
    if (castSession) { try { castSession.stop(); } catch {} }
    if (!quitting) flushSaves();
    if (windows.length && !quitting) { writeJSONSync('session.json', sessionSnapshot()); writeJSONSync('settings.json', settings); }
    if (!quitting) writeJSONSync('essentials.json', essentials);
    quitting = true;
  });
  app.on('web-contents-created', (_e, wc) => {
    // Block navigation into the sidebar UI and harden every webContents.
    wc.on('will-attach-webview', (e) => e.preventDefault());
    // When you last clicked or pressed a key in this page (embedded frames included): pop-ups,
    // downloads and notification requests are only allowed just after that. Touch taps only
    // reach input-event.
    if (wc.getType() === 'window' || wc.getType() === 'browserView') {
      wc.on('before-mouse-event', (_e2, me) => { if (me.type === 'mouseDown') { wc.__act = Date.now(); wc.__leftDown = me.button === 'left' ? Date.now() : 0; wc.__dlLeft = 3; } });
      wc.on('before-input-event', (_e2, ie) => { if (ie.type === 'keyDown') { wc.__act = Date.now(); wc.__dlLeft = 3; } });
      wc.on('input-event', (_e2, ie) => { if (ie.type === 'touchStart' || ie.type === 'gestureTap') { wc.__act = Date.now(); wc.__dlLeft = 3; } });
    }
    // A page asking "Leave site? Changes you made may not be saved" (a beforeunload prompt):
    // Electron cancels the navigation without a word unless told otherwise, so links, reload
    // and Back did nothing on those sites until the page was closed. Leave, as asked.
    wc.on('will-prevent-unload', (e) => e.preventDefault());
    // Blocked sites, before the restart that blocks them completely: no page or frame (a video
    // player inside a stream site, say) from them loads, typed, clicked or redirected to.
    wc.on('will-frame-navigate', (e) => { if (isBlockSiteUrl(e.url)) e.preventDefault(); });
    wc.on('will-redirect', (e) => { if (isBlockSiteUrl(e.url)) e.preventDefault(); });
    wc.on('did-start-navigation', (e) => {
      if (!e.isMainFrame || e.isSameDocument || !isBlockSiteUrl(e.url)) return;
      let host = ''; try { host = new URL(e.url).hostname; } catch {}
      const page = `<!doctype html><meta charset=utf-8><title>Blocked</title><body style="font:15px system-ui;background:#1b1b1d;color:#ddd;display:grid;place-items:center;height:90vh;margin:0"><div><h2 style="margin:0 0 8px">${host.replace(/[<>&"]/g, '')} is blocked</h2><p style="color:#999;margin:0">It's on your blocked sites list (Settings → Privacy).</p></div>`;
      setImmediate(() => { if (!wc.isDestroyed()) wc.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(page)).catch(() => {}); });
    });
    // Tabs and sign-in popups both need the Google sign-in user agent switch.
    if (wc.getType() === 'window' || wc.getType() === 'browserView') guardUserAgent(wc);
    // Web pages (tabs and their popups) get the reported Chrome identity on their first web load.
    if (wc.getType() === 'window' || wc.getType() === 'browserView') {
      wc.on('did-start-navigation', (e) => {
        if (!wc.__driftIdentity && !wc.__driftSignin && e.isMainFrame && /^https?:/.test(e.url) && !isSignin(e.url)) applyIdentity(wc);
      });
    }
  });
}
