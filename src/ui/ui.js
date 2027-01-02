/* Drift sidebar UI */
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const send = (...a) => window.drift.send(...a);

let S = null;          // last state from main
let content = { x: 0, y: 0, width: 0, height: 0 };
let panel = null;      // null | 'settings' | 'downloads'
let paletteNewTab = false;
let paletteItems = [];
let paletteSel = 0;
let dragId = null;
let EXT = [];          // installed extensions
let BM = [];           // bookmarks bar items
let PW = [];           // saved password list (no secrets)
let AF = [];           // saved forms (name, email, phone, address)
let lastLayout = null;
let paletteAnchored = false;

// Fill static icons
document.querySelectorAll('[data-i]').forEach(el => { el.insertAdjacentHTML('afterbegin', icon(el.dataset.i, el.classList.contains('wb') ? 14 : 16)); });

function hostOf(u) { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return ''; } }
function isInternal(u) { return !u || u.startsWith('drift:') || u === 'about:blank'; }

const PALETTE = ['#e5484d', '#f76b15', '#ffb224', '#30a46c', '#12a594', '#0090ff', '#6e56cf', '#d6409f'];
function letterColor(s) { let h = 0; for (const c of s) h = (h * 31 + c.charCodeAt(0)) >>> 0; return PALETTE[h % PALETTE.length]; }

// Drift's logo in miniature (three waves on an accent tile), for the home page tab.
function driftMark(size = 16) {
  const w = (y, o) => `<path d="M4.6 ${y}q3.7 2.5 7.4 0t7.4 0" opacity="${o}"/>`;
  return `<span class="fav drift-mark" style="width:${size}px;height:${size}px"><svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2.5" stroke-linecap="round">${w(7.6, 1)}${w(12, .88)}${w(16.4, .74)}</svg></span>`;
}
function favHTML(t, size = 16) {
  if (t.loading && !t.asleep) return `<span class="fav"><span class="spinner"></span></span>`;
  if (isInternal(t.url)) {
    const page = (/^drift:\/\/([a-z]+)/.exec(t.url || '') || [])[1];
    const own = { history: 'clock', ai: 'sparkle', whatsnew: 'star', reader: 'reader' }[page];
    if (own) return `<span class="fav" style="color:var(--accent);width:${size}px;height:${size}px">${icon(own, size)}</span>`;
    return driftMark(size);   // the home page and blank tabs: Drift's own mark
  }
  const h = hostOf(t.url) || '?';
  const letter = `<span class="letter" style="background:${letterColor(h)};width:${size}px;height:${size}px">${esc(h[0])}</span>`;
  if (!t.favicon) return `<span class="fav" style="width:${size}px;height:${size}px">${letter}</span>`;
  return `<span class="fav" style="width:${size}px;height:${size}px"><img src="${esc(t.favicon)}" style="width:${size}px;height:${size}px"><template>${letter}</template></span>`;
}

// Broken favicon → fall back to a letter badge (CSP forbids inline onerror)
document.addEventListener('error', (e) => {
  const img = e.target;
  if (img.tagName === 'IMG' && img.nextElementSibling && img.nextElementSibling.tagName === 'TEMPLATE')
    img.replaceWith(img.nextElementSibling.content.cloneNode(true));
}, true);

function tabTitle(t) {
  if (t.title) return t.title;
  if (isInternal(t.url)) return 'New Tab';
  return hostOf(t.url) || t.url;
}

// ---------------------------------------------------------------------- render
// Only touch the page when something changed: rewriting identical markup or values still
// makes the browser restyle and repaint, which adds up while a busy page loads.
function setCls(el, c) { if (el && el.className !== c) el.className = c; }
function setHTML(el, html) { if (el && el.__h !== html) { el.innerHTML = html; el.__h = html; } }
const varCache = {};
function setVar(name, v) { if (varCache[name] !== v) { varCache[name] = v; document.documentElement.style.setProperty(name, v); } }
function render() {
  if (!S) return;
  const b = document.body;
  b.classList.toggle('dark', S.dark);
  b.classList.toggle('light', !S.dark);
  b.classList.toggle('hidden-bar', S.settings.sidebarHidden);
  b.classList.toggle('docked', !S.settings.sidebarHidden);
  b.classList.toggle('over-palette', ['palette', 'modal', 'extmenu', 'siteinfo', 'dlmenu', 'railpeek', 'bmpop', 'zoompop', 'castpop', 'ask', 'tweakpop'].includes(S.overlay));
  b.classList.toggle('rail', !!S.settings.sidebarRail && !S.settings.sidebarHidden);
  b.classList.toggle('bm-on', !!S.settings.titleBar && !!S.settings.bookmarksBar);
  b.classList.toggle('over-peek', S.overlay === 'peek');
  b.classList.toggle('compact', !!S.settings.compact);
  b.classList.toggle('no-motion', S.settings.motion === false);
  // Compact mode: the toolbar shows while the mouse is at the top edge, and stays while one of
  // its menus is open.
  const wasTop = b.classList.contains('over-top');
  b.classList.toggle('over-top', !!S.settings.compact && ['peektop', 'extmenu', 'dlmenu', 'bmpop', 'siteinfo', 'zoompop', 'castpop', 'tweakpop'].includes(S.overlay));
  if (!wasTop && b.classList.contains('over-top')) requestAnimationFrame(() => renderBookmarks());   // it measured nothing while hidden
  b.classList.toggle('no-titlebar', !S.settings.titleBar);
  renderSide();
  const act = S.tabs.find(t => t.id === S.activeId);
  document.title = act ? (tabTitle(act) + ' — Drift') : 'Drift';
  if (!b.classList.contains('platform-' + S.platform)) { [...b.classList].filter(c => c.startsWith('platform-')).forEach(c => b.classList.remove(c)); b.classList.add('platform-' + S.platform); }
  setVar('--accent', (S.themeInfo && S.themeInfo.accent) || S.settings.accent);
  applyTint();
  setVar('--sw', S.settings.sidebarWidth + 'px');
  applyLook();
  setVar('--fw', Math.round(Math.min(S.settings.sidebarWidth, 260) * 0.88) + 'px');   // slide-out width
  applyHole();
  applyWallpaper();
  const inSplit = (S.splits || []).find(sp => sp.a === S.activeId || sp.b === S.activeId);
  const inGrid = !!(S.grid && S.grid.ids.includes(S.activeId));
  const spb = $('#a-split');
  spb.classList.toggle('on', !!inSplit || inGrid);
  setHTML(spb, icon(inGrid ? 'grid' : inSplit && inSplit.dir === 'col' ? 'splitcol' : 'split'));
  spb.title = inGrid ? 'Multiviewer options' : inSplit ? 'Split view options' : 'Split view or multiviewer';

  // nav
  document.querySelectorAll('[data-nav=back]').forEach(b => b.disabled = !S.nav.canGoBack);
  document.querySelectorAll('[data-nav=fwd]').forEach(b => b.disabled = !S.nav.canGoForward);
  document.querySelectorAll('[data-nav=reload]').forEach(b => { setHTML(b, icon(S.nav.loading ? 'stop' : 'reload')); b.title = S.nav.loading ? 'Stop' : 'Reload (Ctrl+R)'; });
  const railTitle = S.settings.sidebarRail ? 'Expand sidebar' : 'Collapse sidebar to icons';
  $('#tb-sidebar').title = railTitle; $('#btn-collapse').title = railTitle;
  renderAddr();
  document.querySelectorAll('[data-win=max]').forEach(b => { setHTML(b, icon(S.maximized ? 'restore' : 'max', 14)); b.title = S.maximized ? 'Restore' : 'Maximize'; });

  // url pill
  const url = S.nav.url;
  const ut = $('#u-text'), ui = $('#u-icon');
  if (isInternal(url)) {
    if (ut.textContent !== 'Search or enter address' || ut.__h) { ut.textContent = 'Search or enter address'; ut.__h = null; } setCls(ut, 'u-text placeholder');
    setHTML(ui, icon('search')); setCls(ui, 'u-icon');
  } else {
    let host = url, rest = '';
    try { const u = new URL(url); host = u.hostname.replace(/^www\./, ''); rest = (u.pathname === '/' ? '' : u.pathname) + u.search; } catch {}
    setHTML(ut, `${esc(host)}<span class="path">${esc(rest)}</span>`); setCls(ut, 'u-text');
    setHTML(ui, icon(S.nav.secure ? 'lock' : 'info', 15)); setCls(ui, 'u-icon' + (S.nav.secure ? ' secure' : ''));
    ui.title = S.nav.secure ? 'Connection is secure' : 'Connection is not secure';
  }
  const sh = $('#btn-shield');
  sh.classList.toggle('off', !S.nav.shieldsOn);
  setHTML(sh.querySelector('span'), icon(S.nav.shieldsOn ? 'shield' : 'shieldoff'));
  bumpCount($('#shield-count'), S.nav.shieldsOn && S.nav.blocked ? S.nav.blocked : '');
  sh.title = isInternal(url) ? 'Shields' : S.nav.shieldsOn
    ? `Shields are up on ${hostOf(url)} — ${S.nav.blocked} blocked. Click to turn off for this site.`
    : `Shields are down on ${hostOf(url)}. Click to turn on.`;
  sh.hidden = isInternal(url);

  setHTML($('#blocked-total'), S.blockedTotal ? `${icon('shield', 12)}${S.blockedTotal.toLocaleString()} blocked` : '');
  toggleFlips();
  renderDownloadIndicators();

  renderTabs();
  syncActions();
  if (panel === 'settings') renderSettings();
  if (panel === 'extensions') renderExtensions();
  if (panel === 'volume') renderVolume();
  $('#vol-dot').hidden = !S.tabs.some(t => t.volume !== 1);
  // A new version is downloaded and waits for a restart.
  // The dot appears as soon as a new version is found (while it downloads); the Update pill
  // once it's ready to install.
  const updReady = !!(S.update && S.update.status === 'ready');
  const updComing = !!(S.update && S.update.status === 'downloading');
  if (document.body.classList.contains('upd-ready') !== updReady) document.body.classList.toggle('upd-ready', updReady);
  const pillWas = $('#upd-pill').hidden;
  $('#upd-dot').hidden = !(updReady || updComing); $('#upd-pill').hidden = !updReady;
  if (pillWas && updReady && motionOK()) $('#upd-pill').animate([{ transform: 'scale(.4)', opacity: 0 }, { transform: 'scale(1.12)', opacity: 1, offset: .5 }, { transform: 'none', opacity: 1, boxShadow: '0 0 0 0 color-mix(in srgb, var(--accent) 55%, transparent)', offset: .6 }, { transform: 'none', boxShadow: '0 0 0 10px transparent' }], { duration: 1100, easing: 'cubic-bezier(.3,1.3,.5,1)' });   // a new version is ready: the pill pops in and sends out one ring
  const updTip = updReady ? `Drift ${S.update.version} is ready · click to restart and update` : '';
  if ($('#upd-pill').title !== updTip) $('#upd-pill').title = updTip;
  const gearTip = updReady ? `Settings · Drift ${S.update.version} is ready to install`
    : updComing ? `Settings · downloading Drift ${S.update.version}${S.update.percent ? ` (${S.update.percent}%)` : ''}` : 'Settings';
  if ($('#btn-settings').title !== gearTip) $('#btn-settings').title = gearTip;
  if (panel === 'downloads') renderDownloads();
  $('#palette-wrap').hidden = S.overlay !== 'palette';
  $('#modal-wrap').hidden = S.overlay !== 'modal';
  if (S.overlay !== 'extmenu') $('#extmenu-wrap').hidden = true;
  if (S.overlay !== 'siteinfo') $('#siteinfo-wrap').hidden = true;
  if (S.overlay !== 'dlmenu') $('#dlmenu-wrap').hidden = true; else renderDlMenu();
  if (S.overlay !== 'zoompop') $('#zoompop-wrap').hidden = true;
  if (S.overlay !== 'tweakpop') $('#tweakpop-wrap').hidden = true; else renderTweakPop();
  { const tw = S.nav && S.nav.tweaks, b = $('#tb-tweaks'); b.hidden = !tw; if (tw) { const n = tw.items.filter(x => x.on).length; b.title = `Tweaks for ${tw.name} (${n} on)`; b.classList.toggle('on', n > 0); } }
  if (S.overlay !== 'castpop' && !$('#castpop-wrap').hidden && !pendingOverlay) closeCastPop(true);
  syncAsk();
  if (S.overlay !== 'railpeek' && document.body.classList.contains('rail-open') && !(pendingOverlay && pendingOverlay.mode === 'railpeek')) instantRail(() => document.body.classList.remove('rail-open', 'rail-in', 'rail-closing'));
  if (S.overlay !== 'bmpop') closeBmPopups(true);
  if (panel === 'passwords') renderPasswords();
  if (panel === 'forms') renderForms();
  placeActions();
  $('#findbar').hidden = !S.findOpen;
}

// The toolbar's address field (separate from the sidebar pill used when the toolbar is off).
function renderAddr() {
  const url = S.nav.url;
  const at = $('#a-text'), ai = $('#a-icon');
  if (isInternal(url)) {
    if (at.textContent !== 'Search or enter address' || at.__h) { at.textContent = 'Search or enter address'; at.__h = null; } setCls(at, 'a-text placeholder');
    setHTML(ai, icon('search', 15)); setCls(ai, 'a-icon'); ai.title = '';
  } else {
    let host = url, rest = '';
    try { const u = new URL(url); host = u.hostname.replace(/^www\./, ''); rest = (u.pathname === '/' ? '' : u.pathname) + u.search; } catch {}
    setHTML(at, `${esc(host)}<span class="path">${esc(rest)}</span>`); setCls(at, 'a-text');
    if (addrWas.tab === S.activeId && addrWas.url !== url && addrWas.url && !isInternal(addrWas.url) && motionOK()) {
      const dir = Date.now() - navDir.at < 4000 ? navDir.d : 1; navDir = { d: 1, at: 0 };
      at.animate([{ transform: `translateX(${dir * 22}px)`, opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 260, easing: 'cubic-bezier(.2,.8,.3,1)' });
    }
    setHTML(ai, icon(S.nav.secure ? 'lock' : 'info', 14)); setCls(ai, 'a-icon' + (S.nav.secure ? ' secure' : '') + ' clickable');
    ai.title = (S.nav.secure ? 'Connection is secure' : 'Connection is not secure') + ' · click for site info';
  }
  addrWas = { tab: S.activeId, url };
  const internal = isInternal(url);
  const star = $('#a-star');
  star.hidden = internal;
  setHTML(star, icon(S.nav.bookmarked ? 'starfill' : 'star', 15));
  if (S.nav.bookmarked && !star.classList.contains('on') && starTab === S.activeId) { popStar(star); starAt = Date.now(); }
  else if (!S.nav.bookmarked && star.classList.contains('on') && starTab === S.activeId && motionOK()) {   // un-bookmarking: the star deflates
    const sv = star.querySelector('svg'); if (sv) sv.animate([{ transform: 'scale(1.15)' }, { transform: 'scale(.6) rotate(-25deg)', opacity: .5, offset: .45 }, { transform: 'none', opacity: 1 }], { duration: 420, easing: 'cubic-bezier(.3,1.3,.5,1)' });
  }
  starTab = S.activeId;
  star.classList.toggle('on', S.nav.bookmarked);
  star.title = S.nav.bookmarked ? 'Remove bookmark (Ctrl+D)' : 'Bookmark this page (Ctrl+D)';
  // Zoom: a magnifier at 100%, the zoom level (lit) otherwise; opens − / % / + / Reset.
  const zb = $('#a-zoom'), z = S.nav.zoom || 100;
  zb.hidden = internal && z === 100;
  setHTML(zb, z === 100 ? icon('zoom', 15) : `<span>${z}%</span>`);
  if (zoomWas.tab === S.activeId && zoomWas.z !== z && z !== 100 && zoomWas.z !== 100) rollIn(zb.firstElementChild, z > zoomWas.z);
  zoomWas = { tab: S.activeId, z };
  loadLine(!!S.nav.loading && !internal, S.activeId);
  zb.classList.toggle('on', z !== 100);
  zb.title = z === 100 ? 'Zoom' : `Zoom: ${z}% · click to change or reset`;
  $('#zp-val').textContent = z + '%';
  $('#zp-reset').disabled = z === 100;
  // Reader view: on web pages, and lit while reading (click to go back to the page).
  const rd = $('#a-reader'), reading = url.startsWith('drift://reader/');
  rd.hidden = !reading && (internal || !/^https?:/i.test(url));
  setHTML(rd, icon('reader', 15)); rd.classList.toggle('on', reading);
  rd.title = reading ? 'Leave reader view (Ctrl+Alt+R)' : 'Reader view (Ctrl+Alt+R)';
  const dk = $('#a-dark');
  dk.hidden = internal || !S.settings.forceDark;
  setHTML(dk, icon(S.nav.dark ? 'moonfill' : 'moon', 14));
  dk.classList.toggle('on', S.nav.dark);
  dk.title = S.nav.darkSite ? `Force dark is on for ${hostOf(url)} — click to turn it off for this site` : `Force dark is off for ${hostOf(url)} — click to turn it on`;
  // Downloads on this site: allowed (plain arrow) or blocked (crossed out, lit).
  const nd = $('#a-nodl');
  nd.hidden = internal || !/^https?:/i.test(url) || !/\./.test(hostOf(url));   // (not for localhost)
  setHTML(nd, icon(S.nav.noDl ? 'nodownload' : 'download', 14));
  nd.classList.toggle('on', !!S.nav.noDl);
  nd.title = S.nav.noDl ? `Downloads are blocked on ${hostOf(url)} — click to allow them` : `Block downloads on ${hostOf(url)}`;
  const sh = $('#a-shield');
  sh.hidden = internal;
  sh.classList.toggle('off', !S.nav.shieldsOn);
  setHTML(sh.querySelector('span'), icon(S.nav.shieldsOn ? 'shield' : 'shieldoff', 15));
  const blockedNow = uboBlocked();
  bumpCount($('#a-shield-count'), S.uboId ? blockedNow : (S.nav.shieldsOn && S.nav.blocked ? S.nav.blocked : ''));
  sh.title = S.uboId ? `uBlock Origin${blockedNow ? ` — ${blockedNow} blocked on this page` : ''}. Click for options, or to turn it off for this site.` : $('#btn-shield').title;
  if (S.uboId) { sh.classList.remove('off'); setHTML(sh.querySelector('span'), icon('shield', 15)); }
}

function applyWallpaper() {
  const css = S.wallpaperCss || '';
  document.body.classList.toggle('has-wp', !!css);
  const wp = $('#wp');
  if (wp.dataset.css !== css) { wp.style.background = css; wp.dataset.css = css; }
  const blur = Number(S.settings.wallpaperBlur) || 0;
  wp.style.filter = blur ? `blur(${blur}px)` : '';
  wp.style.inset = blur ? `-${blur * 2}px` : '0';
  document.documentElement.style.setProperty('--wp-dim', String(S.settings.wallpaperDim ?? 0.35));
}

// Extension buttons live in the toolbar when it's on, otherwise under the sidebar pill.
function placeActions() {
  const list = $('#actions'), wrap = $('#actions-wrap');
  const target = S && S.settings.titleBar ? $('#tb-actions') : $('#ext-bar');
  if (wrap.parentElement !== target) target.append(wrap);
  list.setAttribute('alignment', S && S.settings.titleBar ? 'bottom left' : 'bottom right');
}

function applyHole() {
  const w = $('#wash');
  if (S && ['palette', 'modal', 'extmenu', 'siteinfo', 'dlmenu', 'railpeek', 'bmpop', 'zoompop', 'castpop', 'ask', 'tweakpop'].includes(S.overlay)) {
    const { x, y, width: cw, height: ch } = content;
    w.style.clipPath = `polygon(evenodd, 0 0, 100% 0, 100% 100%, 0 100%, 0 0, ${x}px ${y}px, ${x + cw}px ${y}px, ${x + cw}px ${y + ch}px, ${x}px ${y + ch}px, ${x}px ${y}px)`;
  } else w.style.clipPath = '';
}

// Tabs are updated in place (keyed by tab id) instead of rebuilt, so a tab you're pressing or
// dragging is never replaced mid-gesture: a rebuild would cancel the drag. While a drag is in
// progress, updates wait until it ends.
let tabsPending = false;
// When tabs are added, closed or moved (not on every title or icon change), they animate: new
// ones ease in, closed ones fade where they were while the rest slide into place.
// Drift's own Animations switch (Settings → Look) decides, not Windows' "Animation effects",
// which many people turn off to speed Windows up rather than to avoid motion.
const motionOK = () => document.visibilityState === 'visible' && !(S && S.settings && S.settings.motion === false);
const EASE = 'cubic-bezier(.2,.8,.2,1)';
function syncKeyed(container, items) {
  const have = new Map([...container.children].filter(el => el.dataset.id).map(el => [el.dataset.id, el]));
  const ids = items.map(it => String(it.id));
  const changed = have.size && ids.join() !== [...have.keys()].join() && motionOK();
  const before = changed ? new Map([...have.values()].map(el => [el, el.getBoundingClientRect()])) : null;
  const born = [];
  items.forEach((it, i) => {
    let el = have.get(String(it.id));
    if (!el) { el = document.createElement('div'); el.dataset.id = String(it.id); born.push(el); }
    else have.delete(String(it.id));
    if (el.className !== it.cls) el.className = it.cls;
    if ((el.dataset.f || '') !== (it.f || '')) el.dataset.f = it.f || '';
    if ((el.__fc || '') !== (it.fc || '')) { el.__fc = it.fc || ''; if (it.fc) el.style.setProperty('--fc', it.fc); else el.style.removeProperty('--fc'); }
    if (el.title !== it.title) el.title = it.title;
    if (el.__html !== it.html) { el.innerHTML = it.html; el.__html = it.html; }
    const at = container.children[i];
    if (at !== el) container.insertBefore(el, at || null);
  });
  const gone = [...have.values()];
  for (const el of [...container.children]) if (!el.dataset.id && !el.classList.contains('keep')) el.remove();   // stray drop markers
  // Lots at once (switching workspace, the first draw): no animation, it would only be busy.
  const sweep = changed && sweepOK && gone.length > 6 && !born.length;
  const fold = changed && gone.some(el => foldTo.has(el.dataset.id));
  if (!changed || (born.length + gone.length > 6 && !sweep && !fold)) {
    for (const el of gone) el.remove();
    // Still fly a tab that just came from the other list (say, the first one pinned to an empty Essentials).
    if (born.length <= 2 && motionOK()) for (const el of born) queueMicrotask(() => flyIn(el));
    return;
  }
  const box = container.getBoundingClientRect();
  for (const el of gone) {
    const r = before.get(el);
    if (!r || !r.height) { el.remove(); continue; }
    const gid = el.dataset.id; movedFrom.set(gid, { r, ghost: el }); setTimeout(() => movedFrom.delete(gid), 400);
    delete el.dataset.id; el.classList.add('keep', 'leaving');
    Object.assign(el.style, { position: 'absolute', left: (r.left - box.left + container.scrollLeft) + 'px', top: (r.top - box.top + container.scrollTop) + 'px', width: r.width + 'px', height: r.height + 'px', margin: '0', pointerEvents: 'none' });
    container.appendChild(el);
    const k = gone.indexOf(el);
    if (foldTo.has(gid)) {   // a folder closing: its tabs tuck up into the folder's row, the bottom one first
      el.animate([{ opacity: 1, transform: 'none' }, { opacity: 0, transform: `translateY(${foldTo.get(gid) - r.top}px) scale(.96)` }], { duration: 220, delay: Math.min(gone.length - 1 - k, 10) * 18, easing: 'cubic-bezier(.5,0,.75,0)', fill: 'both' })
        .finished.then(() => el.remove(), () => el.remove());
      continue;
    }
    (sweep ? el.animate([{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'translateX(-60px) rotate(-1.5deg)' }], { duration: 240, delay: Math.min(k, 18) * 24, easing: 'cubic-bezier(.5,0,.75,0)', fill: 'both' })
      : el.animate([{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'scale(.96)' }], { duration: 150, easing: 'ease-in', fill: 'forwards' })).finished.then(() => el.remove(), () => el.remove());
  }
  for (const [el, a] of before) {
    if (!el.isConnected || !el.dataset.id) continue;
    const b = el.getBoundingClientRect(), dx = a.left - b.left, dy = a.top - b.top;
    if (Math.abs(dx) > .5 || Math.abs(dy) > .5) el.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'none' }], { duration: 210, easing: EASE });
  }
  for (const el of born) {
    const id = el.dataset.id;
    // The same tab just left another list (pinned to Essentials, or unpinned): it flies across
    // instead of fading in. Checked after the whole sidebar is drawn, whichever list goes first.
    queueMicrotask(() => {
      if (flyIn(el)) return;
      el.animate([{ opacity: 0, transform: 'translateX(-10px) scale(.97)' }, { opacity: 1, transform: 'none' }], { duration: 200, easing: EASE });
    });
  }
}
// A tab that just left the other list flies across from where it was; false if it didn't.
function flyIn(el) {
  const id = el.dataset.id, from = movedFrom.get(id);
  if (!from || !el.isConnected) return false;
  const to = el.getBoundingClientRect();
  if (!to.width || !to.height) return false;
  movedFrom.delete(id);
  if (from.ghost) from.ghost.remove();
  const dx = from.r.left + from.r.width / 2 - (to.left + to.width / 2), dy = from.r.top + from.r.height / 2 - (to.top + to.height / 2);
  el.animate([{ transform: `translate(${dx}px, ${dy}px) scale(${Math.min(2.5, from.r.width / to.width)}, ${Math.min(2.5, from.r.height / to.height)})`, opacity: .6 },
    { transform: 'none', opacity: 1 }], { duration: 340, easing: 'cubic-bezier(.3,1.25,.5,1)' });
  return true;
}
const movedFrom = new Map();   // tab id → where it just was, for a tab moving between lists
function renderTabs() {
  if (dragId != null) { tabsPending = true; return; }
  tabsPending = false;
  // Switching tabs: the highlight slides from the old tab to the new one.
  const slideFrom = S.activeId !== lastActiveId && lastActiveId != null && motionOK() ? document.querySelector(`#tablist [data-id="${lastActiveId}"]`) : null;
  const slideRect = slideFrom && slideFrom.getBoundingClientRect();
  queueMicrotask(() => slideSelection(slideRect));
  lastActiveId = S.activeId;
  const wsFrom = lastWs; lastWs = S.ws;
  // A sweep only for tabs actually closed: not a workspace switch or a folder folding away.
  sweepOK = wsFrom === S.ws && !(S.folders || []).some(f => f.collapsed && foldWas.get(f.id) === false);
  if (wsFrom !== undefined && wsFrom !== S.ws && S.ws && wsFrom && motionOK()) queueMicrotask(() => slideWorkspace(wsFrom, S.ws));
  const ess = $('#essentials'), list = $('#tablist');
  const pinned = S.tabs.filter(t => t.pinned);
  // With workspaces on, the list shows the current workspace's tabs (Essentials are shared).
  const wsList = S.ws ? S.settings.wsList : [];
  const normal = S.tabs.filter(t => !t.pinned && (!S.ws || (t.ws || (wsList[0] || {}).id) === S.ws));
  renderWsBar(wsList);
  syncKeyed(ess, pinned.map(t => ({
    id: t.id, cls: `ess ${t.id === S.activeId ? 'active' : ''} ${t.asleep ? 'asleep' : ''}`.trim(), title: S.settings.tabPreviews ? '' : tabTitle(t) + (t.asleep ? ' (not loaded)' : ''),
    html: `${favHTML(t, 18)}${t.audible || t.muted ? `<button class="audio" data-act="mute" title="${t.muted ? 'Unmute' : 'Mute'} tab">${audioIcon(t, 13)}</button>` : ''}`,
  })));
  // The + tile at the end (a wide "Add Essentials" bar while there are none) opens the
  // command bar to pick a site.
  let add = ess.querySelector('.ess-add');
  if (!add) {
    add = document.createElement('button'); add.className = 'ess-add keep';
    add.innerHTML = `${icon('plus', 15)}<span>Add Essentials</span>`;
    add.addEventListener('click', (e) => { e.stopPropagation(); openEssentialsPicker(); });
  }
  add.title = 'Add an Essential: a site you always keep at hand';
  if (ess.lastElementChild !== add) ess.append(add);
  ess.classList.toggle('none', !pinned.length);
  const splitClass = (t) => {
    const sp = (S.splits || []).find(x => x.a === t.id || x.b === t.id);
    if (!sp) return '';
    const i = normal.indexOf(t), partner = sp.a === t.id ? sp.b : sp.a;
    const prevIs = normal[i - 1] && normal[i - 1].id === partner, nextIs = normal[i + 1] && normal[i + 1].id === partner;
    const shown = sp.a === S.activeId || sp.b === S.activeId;
    return 'in-split' + (shown ? ' split-shown' : '') + (nextIs ? ' split-first' : prevIs ? ' split-last' : '');
  };
  tabRow.split = splitClass;
  // Folders: a header before each folder's tabs; a folded-away folder shows only the tab you're on.
  const fmap = new Map((S.folders || []).map(f => [f.id, f]));
  const rows = [];
  normal.forEach((t, i) => {
    const f = t.folder && fmap.get(t.folder);
    if (f && (i === 0 || normal[i - 1].folder !== f.id)) {
      const n = normal.filter(x => x.folder === f.id).length;
      rows.push({ id: 'f:' + f.id, f: f.id, fc: FOLDER_HEX[f.color] || FOLDER_HEX.blue, cls: `folder ${f.collapsed ? 'collapsed' : ''}`.trim(), title: f.name + (f.collapsed ? ' (click to open)' : ''),
        html: `<span class="fchev">${icon('chev', 10)}</span><span class="fic">${icon('folder', 15)}</span><span class="fname">${esc(f.name)}</span><span class="fcount">${n}</span><button class="fadd" data-act="fadd" title="New tab in this folder">${icon('plus', 11)}</button>` });
    }
    if (f && f.collapsed && t.id !== S.activeId) return;
    const last = f && !(normal[i + 1] && normal[i + 1].folder === f.id);
    rows.push({ t, f: f ? f.id : '', fc: f ? FOLDER_HEX[f.color] || FOLDER_HEX.blue : '', inF: f ? ' in-folder' + (last ? ' folder-last' : '') : '' });
  });
  markFolding(list);
  syncKeyed(list, rows.map(r => r.t ? { ...tabRow(r.t, r.inF), f: r.f, fc: r.fc } : r));
  foldTo.clear();
  // A folder opening: its tabs drop out of the header one after another.
  const opened = (S.folders || []).filter(f => !f.collapsed && foldWas.get(f.id) === true).map(f => f.id);
  foldWas = new Map((S.folders || []).map(f => [f.id, !!f.collapsed]));
  if (opened.length && motionOK()) for (const fid of opened) {
    [...list.querySelectorAll(`.tab[data-f="${fid}"]`)].slice(0, 14).forEach((el, n) => el.animate([{ opacity: 0, transform: 'translateY(-10px) scale(.97)' }, { opacity: 1, transform: 'none' }],
      { duration: 240, delay: n * 28, easing: 'cubic-bezier(.2,.8,.3,1)', fill: 'backwards' }));
  }
  queueMicrotask(sleepZs); queueMicrotask(tabPops);
}
// Look settings: font, tab size, page corners, see-through background, your own CSS.
const UI_FONTS = {
  default: ['Segoe UI (default)', '"Segoe UI Variable Text", "Segoe UI", system-ui, sans-serif'],
  bahnschrift: ['Bahnschrift', 'Bahnschrift, "Segoe UI", system-ui, sans-serif'],
  verdana: ['Verdana', 'Verdana, "Segoe UI", sans-serif'],
  trebuchet: ['Trebuchet', '"Trebuchet MS", "Segoe UI", sans-serif'],
  georgia: ['Georgia (serif)', 'Georgia, "Times New Roman", serif'],
  cascadia: ['Cascadia (mono)', '"Cascadia Code", "Cascadia Mono", Consolas, ui-monospace, monospace'],
};
function applyLook() {
  const st = S.settings, b = document.body;
  setVar('--font', (UI_FONTS[st.uiFont] || UI_FONTS.default)[1]);
  setVar('--prad', st.pageStyle === 'floating' && !st.compact ? (Number(st.corners) || 0) + 'px' : '0px');
  b.classList.toggle('tabs-compact', st.tabSize === 'compact');
  b.classList.toggle('tabs-roomy', st.tabSize === 'roomy');
  b.classList.toggle('mica', !!st.mica && S.platform === 'win32');
  b.classList.toggle('floating', st.pageStyle === 'floating' && !st.compact);
  let el = document.getElementById('user-css');
  if (st.customCss) { if (!el) { el = document.createElement('style'); el.id = 'user-css'; document.head.appendChild(el); } if (el.textContent !== st.customCss) el.textContent = st.customCss; }
  else if (el) el.remove();
}
// The colour theme's tint on Drift's backgrounds (none = Drift's own greys).
function applyTint() {
  const t = S.themeInfo && S.themeInfo.tint, dark = !!S.dark, key = JSON.stringify([t, dark]);
  if (applyTint.k === key) return; applyTint.k = key;
  const st = document.body.style, names = ['--bg', '--card', '--card-2', '--muted', '--faint'];
  names.forEach(n => st.removeProperty(n));
  if (!t) return;
  const hsl = (sat, l) => `hsl(${t.h} ${Math.round(t.s * sat)}% ${l}%)`;
  const v = dark ? { '--bg': hsl(.55, 8), '--card': hsl(.45, 15), '--card-2': hsl(.5, 11), '--muted': hsl(.25, 60), '--faint': hsl(.2, 40) }
                 : { '--bg': hsl(.6, 92), '--card': hsl(.5, 99), '--card-2': hsl(.55, 96), '--muted': hsl(.2, 42), '--faint': hsl(.15, 64) };
  for (const [k, x] of Object.entries(v)) st.setProperty(k, x);
}
function tabRow(t, extra) {
  const splitClass = tabRow.split;
  return {
    id: t.id, cls: `tab ${t.id === S.activeId ? 'active' : ''} ${t.asleep ? 'asleep' : ''} ${splitClass(t)}${S.grid && S.grid.ids.includes(t.id) ? ' in-grid' : ''}${extra || ''}`.replace(/\s+/g, ' ').trim(),
    title: S.settings.tabPreviews ? '' : tabTitle(t) + (t.asleep ? ' (sleeping)' : ''),   // the preview card replaces the tooltip
    html: `${favHTML(t)}<span class="title">${esc(tabTitle(t))}</span>${S.grid && S.grid.ids.includes(t.id) ? `<span class="grid-ic" title="In the multiviewer">${icon('grid', 12)}</span>` : ''}${t.audible || t.muted || t.volume !== 1 ? `<button class="audio" data-act="mute" title="${t.muted ? 'Unmute' : 'Mute'} · volume ${Math.round(t.volume * 100)}% (scroll to adjust)">${audioIcon(t, 18)}</button>` : ''}<button class="close" data-act="close" title="Close (Ctrl+W)">${icon('x', 9)}</button>`,
  };
}
const FOLDER_HEX = { blue: '#3b82f6', purple: '#8b5cf6', pink: '#ec4899', red: '#ef4444', orange: '#f97316', yellow: '#eab308', green: '#22c55e', teal: '#14b8a6', grey: '#94a3b8' };
function editFolder(fid, isNew) {
  const f = (S.folders || []).find(x => x.id === fid); if (!f) return;
  openModal(`
    <h3>${isNew ? 'New folder' : 'Edit folder'}</h3>
    <label>Name<input name="name" value="${isNew ? '' : esc(f.name)}" placeholder="${esc(f.name)}" spellcheck="false" maxlength="40"></label>
    <input type="hidden" name="color" value="${esc(f.color)}">
    <div class="f-colors">${Object.entries(FOLDER_HEX).map(([c, h]) => `<button type="button" class="fcol ${c === f.color ? 'on' : ''}" data-fcol="${c}" title="${c}" style="--fc:${h}"></button>`).join('')}</div>
    <div class="actions"><span class="grow"></span><button type="button" data-m="cancel">Cancel</button><button type="submit" class="primary">Save</button></div>`,
  (d) => send('folder-edit', fid, (d.name || '').trim() || f.name, d.color));
}
window.drift.on('folder-edit', (fid, isNew) => editFolder(fid, isNew));

// Workspace switcher (Settings → Workspaces): one button per workspace, the current one with
// its name; + adds one. Right-click a workspace to rename or delete it.
const WS_ICONS = ['🏠', '💼', '🎮', '📚', '🎵', '🎬', '🛒', '✈️', '💡', '🏀', '💬', '🎨', '🧪', '💰', '🍿', '⭐'];
function wsIcon(w) { return w.icon ? esc(w.icon) : `<b>${esc((w.name || '?')[0].toUpperCase())}</b>`; }
function renderWsBar(wsList) {
  const bar = $('#ws-bar');
  bar.hidden = !wsList.length;
  if (!wsList.length) { bar.__key = ''; return; }
  const key = JSON.stringify([wsList, S.ws]);
  if (bar.__key === key) return;
  bar.__key = key;
  bar.innerHTML = wsList.map(w => `<button class="ws ${w.id === S.ws ? 'on' : ''}" data-ws="${esc(w.id)}" title="${esc(w.name)}${w.id === S.ws ? '' : ' (switch)'} · right-click to rename"><span class="wi">${wsIcon(w)}</span><span class="wn">${esc(w.name)}</span></button>`).join('')
    + `<button class="ws add" data-wsadd title="New workspace">${icon('plus', 13)}</button>`;
  // A workspace you just made: its button pops into the bar.
  const ids = wsList.map(w => w.id), was = wsKnown; wsKnown = ids;
  if (was && motionOK()) for (const id of ids) if (!was.includes(id)) {
    const b = bar.querySelector(`[data-ws="${CSS.escape(id)}"]`);
    if (b) b.animate([{ transform: 'scale(.2)', opacity: 0 }, { transform: 'scale(1.18)', opacity: 1, offset: .6 }, { transform: 'none', opacity: 1 }], { duration: 440, easing: 'cubic-bezier(.3,1.4,.5,1)' });
  }
}
let wsKnown = null;
function editWorkspace(w) {
  const isNew = !w;
  w = w || { name: '', icon: WS_ICONS[(S.settings.wsList || []).length % WS_ICONS.length] };
  openModal(`
    <h3>${isNew ? 'New workspace' : 'Edit workspace'}</h3>
    <label>Name<input name="name" value="${esc(w.name || '')}" placeholder="Work, School, Games…" spellcheck="false" maxlength="40"></label>
    <input type="hidden" name="icon" value="${esc(w.icon || '')}">
    <div class="ws-icons">${WS_ICONS.map(i => `<button type="button" class="wsi ${i === w.icon ? 'on' : ''}" data-icon="${i}">${i}</button>`).join('')}<button type="button" class="wsi ${!w.icon ? 'on' : ''}" data-icon="" title="First letter">Aa</button></div>
    <div class="actions">${!isNew && S.settings.wsList.length > 1 ? `<button type="button" class="danger" data-m="ws-delete" data-ws="${esc(w.id)}">Delete</button>` : ''}
      <span class="grow"></span><button type="button" data-m="cancel">Cancel</button><button type="submit" class="primary">${isNew ? 'Create' : 'Save'}</button></div>`,
  (d) => { const name = (d.name || '').trim() || (isNew ? 'Workspace ' + ((S.settings.wsList || []).length + 1) : w.name); if (isNew) send('ws-add', name, d.icon); else send('ws-edit', w.id, name, d.icon); });
}
$('#modal').addEventListener('click', (e) => {
  const ic = e.target.closest('.wsi'); if (ic) { $('#modal [name=icon]').value = ic.dataset.icon; document.querySelectorAll('#modal .wsi').forEach(b => b.classList.toggle('on', b === ic)); }
  const del = e.target.closest('[data-m="ws-delete"]'); if (del) { closeModal(); send('ws-delete', del.dataset.ws); }
  const fc = e.target.closest('.fcol'); if (fc) { $('#modal [name=color]').value = fc.dataset.fcol; document.querySelectorAll('#modal .fcol').forEach(b => b.classList.toggle('on', b === fc)); }
});
$('#ws-bar').addEventListener('click', (e) => {
  const b = e.target.closest('.ws'); if (!b) return;
  if (b.dataset.wsadd !== undefined) editWorkspace(null);
  else if (b.dataset.ws !== S.ws) send('ws-switch', b.dataset.ws);
});
$('#ws-bar').addEventListener('contextmenu', (e) => { const b = e.target.closest('[data-ws]'); if (!b) return; e.preventDefault(); send('ws-menu', b.dataset.ws); });
window.drift.on('ws-edit', (w) => editWorkspace(w));

// ---------------------------------------------------------------------- tab interactions
function tabEvents(container) {
  container.addEventListener('mousedown', (e) => {
    const el = e.target.closest('[data-id]'); if (!el) return;
    if (el.classList.contains('folder')) { if (e.button === 1) e.preventDefault(); return; }
    const id = Number(el.dataset.id);
    if (e.button === 1) { e.preventDefault(); send('close-tab', id); return; }
    if (e.button !== 0) return;
    // Switching happens on release (endTabDrag), so a tab can be dragged onto the page you're
    // on to split with it. Right-click and the buttons on a tab don't switch.
  });
  container.addEventListener('click', (e) => {
    const el = e.target.closest('[data-id]'); if (!el) return;
    if (el.classList.contains('folder')) { if (e.target.closest('[data-act=fadd]')) send('folder-new-tab', el.dataset.f); else send('folder-toggle', el.dataset.f); return; }
    const id = Number(el.dataset.id);
    const act = e.target.closest('[data-act]');
    if (act && act.dataset.act === 'close') send('close-tab', id);
    if (act && act.dataset.act === 'mute') send('toggle-mute', id);
    if (!act) send('focus-page');
  });
  container.addEventListener('contextmenu', (e) => {
    const el = e.target.closest('[data-id]'); if (!el) return;
    if (el.classList.contains('folder')) { e.preventDefault(); send('folder-menu', el.dataset.f); return; }
    e.preventDefault(); send('tab-menu', Number(el.dataset.id));
  });
  // Dragging is done here with the pointer, not the browser's drag-and-drop: on Windows that
  // was cancelled the moment it started (see startTabDrag).
  container.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    const el = e.target.closest('[data-id]'); if (!el || e.target.closest('[data-act]') || el.classList.contains('folder')) return;
    tabPtr = { id: Number(el.dataset.id), el, x: e.clientX, y: e.clientY, pid: e.pointerId, container, dragging: false };
    try { container.setPointerCapture(e.pointerId); } catch {}
  });
  container.addEventListener('dragstart', (e) => e.preventDefault());
}
tabEvents($('#tablist'));
tabEvents($('#essentials'));
// Tab previews: tell Drift which tab the pointer rests on (it shows the card after a moment).
let hoverTabId = null;
function hoverTab(el) {
  const id = el ? Number(el.dataset.id) : null;
  if (id === hoverTabId) return;
  hoverTabId = id;
  if (id == null) { send('tab-hover', null); return; }
  const r = el.getBoundingClientRect();
  send('tab-hover', id, { x: r.left, y: r.top, width: r.width, height: r.height });
}
for (const c of [$('#tablist'), $('#essentials')]) {
  c.addEventListener('pointerover', (e) => { if (dragId != null || tabPtr) return; const el = e.target.closest('[data-id]'); hoverTab(el && el.classList.contains('folder') ? null : el); });
  c.addEventListener('pointerleave', () => hoverTab(null));
}
document.addEventListener('pointerdown', () => hoverTab(null), true);
document.addEventListener('wheel', () => hoverTab(null), { passive: true, capture: true });

// ---------------------------------------------------------------------- tab dragging
// Press a tab and move: reorder it in the list, drop it on the pinned area to pin, on the
// bookmarks bar (or a folder there) to bookmark it, or anywhere else (the page, outside the
// window, another Drift window) to move it out: Drift decides from where the cursor ends up.
let tabPtr = null;
function tabDropAt(x, y, dragged = tabPtr && tabPtr.id) {
  const inView = x >= 0 && y >= 0 && x < window.innerWidth && y < window.innerHeight;
  const el = inView ? document.elementFromPoint(x, y) : null;
  if (!el) return { kind: 'out' };                        // outside the window
  if (el.closest('#essentials')) return { kind: 'pin' };
  if (el.closest('#tablist, .tabs-head')) return { kind: 'list' };
  if (el.closest('#bmbar')) return { kind: 'bm', el };
  // Over the page area: split view with the page you're on (its left or right half). A tab that
  // can't be split with it (the page itself, or the multiviewer) moves out into its own window.
  const c = content;
  if (x >= c.x && x < c.x + c.width && y >= c.y && y < c.y + c.height) {
    const id = dragged;
    const inGrid = S.grid && S.grid.ids && S.grid.ids.includes(S.activeId);
    const sp = (S.splits || []).find(s => s.a === S.activeId || s.b === S.activeId);
    const canSplit = id != null && !inGrid && (id !== S.activeId || (sp && (sp.a === id || sp.b === id)));
    if (canSplit) return { kind: 'split', side: x < c.x + c.width / 2 ? 'left' : 'right' };
    return { kind: 'out' };
  }
  return { kind: 'none' };
}
let splitSide = null;   // the half shown while a tab is dragged over the page
function previewSplit(side) { if (side === splitSide) return; splitSide = side; send('split-preview', side); }
// Where a tab dropped on Essentials goes: before the tile under or after the pointer, in
// reading order (works for the grid and for the slim sidebar's single column).
function essBefore(e, exceptId) {
  const tiles = [...$('#essentials').querySelectorAll('.ess')].filter(r => Number(r.dataset.id) !== exceptId);
  return tiles.find(r => { const b = r.getBoundingClientRect(); return e.clientY < b.top + b.height / 2 || (e.clientY < b.bottom && e.clientX < b.left + b.width / 2); }) || null;
}
function showTabDrop(e) {
  document.querySelectorAll('.drop-line').forEach(x => x.remove());
  clearBmDrop();
  $('#essentials').classList.toggle('drop-target', true);
  const d = tabDropAt(e.clientX, e.clientY);
  document.body.classList.toggle('tab-out', d.kind === 'out');
  document.querySelectorAll('.ess-drop').forEach(x => x.remove());
  document.querySelectorAll('.drop-split').forEach(x => x.classList.remove('drop-split'));
  previewSplit(d.kind === 'split' ? d.side : null);
  if (d.kind === 'pin') {
    const mark = document.createElement('div'); mark.className = 'ess-drop';
    const before = essBefore(e, tabPtr && tabPtr.id);
    $('#essentials').insertBefore(mark, before || $('#essentials .ess-add'));
  } else if (d.kind === 'list') {
    document.querySelectorAll('.folder.drop-into').forEach(x => x.classList.remove('drop-into'));
    const L = listDrop(e, tabPtr && tabPtr.id);
    if (L.into) L.into.classList.add('drop-into');
    else if (L.onto) L.onto.classList.add('drop-split');
    else {
      const line = document.createElement('div'); line.className = 'drop-line' + (L.folder ? ' in-folder' : '');
      if (L.folder) line.style.setProperty('--fc', (L.before || L.prev).style.getPropertyValue('--fc'));
      L.before ? L.before.before(line) : $('#tablist').append(line);
    }
  } else if (d.kind === 'bm') {
    $('#bmbar').classList.add('drop-target');
    const folder = bmFolderUnder({ target: d.el, clientX: e.clientX });
    if (folder) folder.classList.add('drop-into');
    else { const { before } = bmDropIndex(e.clientX); const line = document.createElement('i'); line.className = 'bm-drop'; before ? before.before(line) : $('#bm-items').append(line); }
  }
}
// Where a tab dropped in the list goes: onto a folder's header (into it, at the end), or
// between two rows: inside a folder when both sides are that folder (or just below its header).
function listDrop(e, id) {
  const rows = [...$('#tablist').querySelectorAll('.tab, .folder')].filter(r => r.dataset.id !== String(id));
  const into = rows.find(r => { if (!r.classList.contains('folder')) return false; const b = r.getBoundingClientRect(); return e.clientY >= b.top + b.height * 0.25 && e.clientY < b.bottom - b.height * 0.25; });
  if (into) return { into };
  // Onto the middle of another tab: split view with it (the edges still reorder).
  const onto = rows.find(r => { if (r.classList.contains('folder') || !r.classList.contains('tab')) return false; const b = r.getBoundingClientRect(); return e.clientX >= b.left && e.clientX < b.right && e.clientY >= b.top + b.height * 0.3 && e.clientY < b.bottom - b.height * 0.3; });
  if (onto) return { onto };
  const bi = rows.findIndex(r => e.clientY < r.getBoundingClientRect().top + r.offsetHeight / 2);
  const before = bi >= 0 ? rows[bi] : null, prev = bi < 0 ? rows[rows.length - 1] : rows[bi - 1] || null;
  let folder = null;
  if (prev && prev.classList.contains('folder') && !prev.classList.contains('collapsed')) folder = prev.dataset.f;
  else if (prev && before && prev.dataset.f && !before.classList.contains('folder') && prev.dataset.f === before.dataset.f) folder = prev.dataset.f;
  return { before, prev, folder };
}
function endTabDrag(e, cancelled) {
  const p = tabPtr; tabPtr = null;
  if (!p) return;
  try { p.container.releasePointerCapture(p.pid); } catch {}
  if (!p.dragging) { if (!cancelled) send('activate', p.id, true); return; }
  const id = p.id;
  if (!cancelled) {
    const d = tabDropAt(e.clientX, e.clientY, id);
    if (d.kind === 'split') send('split-drop', id, d.side);
    else if (d.kind === 'list') {
      const L = listDrop(e, id);
      const sp = (S.splits || []).find(s => s.a === id || s.b === id);
      if (L.onto) {
        // Dropped onto another tab: the two open side by side (this one on the right).
        send('split-drop', id, 'right', Number(L.onto.dataset.id));
      } else if (sp) send('unsplit-tab', id);   // dragged out of its pair: back to a tab of its own
    }
    if (d.kind === 'list' && !listDrop(e, id).onto) {
      const L = listDrop(e, id);
      const others = S.tabs.filter(t => t.id !== id);
      const pinnedCount = others.filter(t => t.pinned).length;
      let idx;
      if (L.into) { const fid = L.into.dataset.f; let last = -1; others.forEach((t, i) => { if (t.folder === fid) last = i; }); idx = last + 1; send('move-tab', id, Math.max(idx, pinnedCount), false, fid); }
      else {
        const b = L.before;
        const bid = !b ? null : b.classList.contains('folder') ? (others.find(t => t.folder === b.dataset.f) || {}).id : Number(b.dataset.id);
        idx = bid != null ? others.findIndex(t => t.id === bid) : others.length;
        if (idx < 0) idx = others.length;
        send('move-tab', id, Math.max(idx, pinnedCount), false, L.folder || null);
      }
    } else if (d.kind === 'pin') {
      const tiles = [...$('#essentials').querySelectorAll('.ess')].filter(r => Number(r.dataset.id) !== id);
      const before = essBefore(e, id);
      const idx = before ? tiles.indexOf(before) : tiles.length;
      send('move-tab', id, idx, true);
    } else if (d.kind === 'bm') {
      const folder = bmFolderUnder({ target: d.el, clientX: e.clientX });
      if (folder) send('bm-add-tab-into', id, folder.dataset.bm);
      else { const { before } = bmDropIndex(e.clientX); const idx = before ? BM.findIndex(b => b.id === before.dataset.bm) : BM.length; send('bm-add-tab', id, idx < 0 ? BM.length : idx); }
    } else if (d.kind === 'out') {
      const r = $('#sidebar').getBoundingClientRect();
      send('tab-drag-end', id, 'none', { x: r.left, y: r.top, width: r.width, height: r.height });
    }
  }
  dragId = null;
  dropLift(cancelled);
  // The half left empty for the preview: Drift fills it on a split drop; otherwise it closes again.
  if (splitSide) { splitSide = null; if (cancelled || tabDropAt(e.clientX, e.clientY, id).kind !== 'split') send('split-preview', null); }
  document.querySelectorAll('.drop-split').forEach(x => x.classList.remove('drop-split'));
  document.body.classList.remove('tab-dragging', 'tab-out');
  document.querySelectorAll('.tab.dragging, .ess.dragging').forEach(x => x.classList.remove('dragging'));
  document.querySelectorAll('.drop-line, .ess-drop').forEach(x => x.remove());
  document.querySelectorAll('.folder.drop-into').forEach(x => x.classList.remove('drop-into'));
  $('#essentials').classList.remove('drop-target');
  clearBmDrop();
  send('focus-page');
  railAfterDrag();
  if (tabsPending && S) renderTabs();
  if (bmPending) renderBookmarks();
}
document.addEventListener('pointermove', (e) => {
  const p = tabPtr; if (!p || e.pointerId !== p.pid) return;
  if (!p.dragging) {
    if (Math.hypot(e.clientX - p.x, e.clientY - p.y) < 6) return;
    p.dragging = true; dragId = p.id;
    p.el.classList.add('dragging');
    document.body.classList.add('tab-dragging');
    liftTab(p.el, e);
    send('tab-drag-start', p.id);
  }
  moveLift(e);
  showTabDrop(e);
});
document.addEventListener('pointerup', (e) => { if (tabPtr && e.pointerId === tabPtr.pid) endTabDrag(e, false); });
document.addEventListener('pointercancel', (e) => { if (tabPtr && e.pointerId === tabPtr.pid) endTabDrag(e, true); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && tabPtr && tabPtr.dragging) endTabDrag(e, true); });

// ---------------------------------------------------------------------- top controls
document.querySelectorAll('[data-nav=back]').forEach(b => b.onclick = () => send('back'));
document.querySelectorAll('[data-nav=fwd]').forEach(b => b.onclick = () => send('forward'));
document.querySelectorAll('[data-nav=reload]').forEach(b => b.onclick = () => send('reload'));
const toggleRail = () => {
  if (S && S.settings.sidebarHidden) { send('toggle-sidebar'); return; }
  if (panel) togglePanel(null);
  send('set', 'sidebarRail', !(S && S.settings.sidebarRail));
};
$('#btn-collapse').onclick = toggleRail;
$('#tb-sidebar').onclick = toggleRail;
$('#addr').addEventListener('click', (e) => {
  if (e.target.closest('#a-icon.clickable')) { openSiteInfo(); return; }
  if (!e.target.closest('.a-btn, .a-shield')) { morphFrom = $('#addr'); openPalette(false, true); }
});
$('#a-star').onclick = () => send('bm-toggle');
$('#a-dark').onclick = () => send('force-dark-site');
$('#a-reader').onclick = () => send('reader');
$('#a-nodl').onclick = () => send('toggle-nodl-site');
// Site tweaks: the toolbar button (only on YouTube, Twitch and X) opens this list of switches.
function renderTweakPop() {
  const tw = S && S.nav && S.nav.tweaks, m = $('#tweakpop');
  if (!tw) { closeTweakPop(); return; }
  setHTML(m, `<div class="twp-head">Tweaks for ${esc(tw.name)}</div>` + tw.items.map(x => `
    <button class="twp-row" data-tweak="${esc(x.id)}" data-on="${x.on}" role="switch" aria-checked="${x.on}">
      <span class="twp-t"><b>${esc(x.name)}</b><small>${esc(x.desc)}</small></span><span class="switch ${x.on ? 'on' : ''}"></span>
    </button>`).join('') + `<div class="twp-foot">Only on ${esc(tw.name)}. Changes apply straight away.</div>`);
}
function openTweakPop() {
  const r = $('#tb-tweaks').getBoundingClientRect(), m = $('#tweakpop');
  renderTweakPop();
  m.style.left = Math.max(8, Math.min(window.innerWidth - 340, r.right - 320)) + 'px';
  m.style.top = (r.bottom + 8) + 'px';
  $('#tweakpop-wrap').hidden = false;
  raiseOverlay('tweakpop');
  setTimeout(() => m.focus({ preventScroll: true }), 0);
}
function closeTweakPop() { pendingOverlay = null; $('#tweakpop-wrap').hidden = true; if (S && S.overlay === 'tweakpop') send('overlay', null); }
$('#tb-tweaks').onclick = (e) => { e.stopPropagation(); if (S && S.overlay === 'tweakpop') closeTweakPop(); else openTweakPop(); };
$('#tweakpop').addEventListener('click', (e) => {
  const row = e.target.closest('[data-tweak]'); if (!row) return;
  const on = row.dataset.on !== 'true';
  row.dataset.on = String(on); row.setAttribute('aria-checked', String(on)); row.querySelector('.switch').classList.toggle('on', on);
  send('tweak-set', row.dataset.tweak, on);
});
$('#tweakpop-wrap').addEventListener('mousedown', (e) => { if (e.target.id === 'tweakpop-wrap') closeTweakPop(); });
document.addEventListener('keydown', (e) => { if (S && S.overlay === 'tweakpop' && e.key === 'Escape') closeTweakPop(); });
// Zoom popover under the address bar's zoom button.
function openZoomPop() {
  const r = $('#a-zoom').getBoundingClientRect(), m = $('#zoompop');
  $('#zp-out').innerHTML = icon('minus', 15); $('#zp-in').innerHTML = icon('plus', 15);
  m.style.left = Math.max(8, Math.min(window.innerWidth - 220, r.left + r.width / 2 - 104)) + 'px';
  m.style.top = (r.bottom + 8) + 'px';
  $('#zoompop-wrap').hidden = false;
  raiseOverlay('zoompop');
  setTimeout(() => m.focus({ preventScroll: true }), 0);
}
function closeZoomPop() { pendingOverlay = null; $('#zoompop-wrap').hidden = true; if (S && S.overlay === 'zoompop') send('overlay', null); }
$('#a-zoom').onclick = (e) => { e.stopPropagation(); if (S && S.overlay === 'zoompop') closeZoomPop(); else openZoomPop(); };
$('#zp-out').onclick = () => send('zoom', -1);
$('#zp-in').onclick = () => send('zoom', 1);
$('#zp-reset').onclick = () => { send('zoom', 0); $('#zoompop').focus({ preventScroll: true }); };
$('#zoompop-wrap').addEventListener('mousedown', (e) => { if (e.target.id === 'zoompop-wrap') closeZoomPop(); });
document.addEventListener('keydown', (e) => {
  if (!S || S.overlay !== 'zoompop') return;
  if (e.key === 'Escape') closeZoomPop();
  else if (e.key === '+' || e.key === '=' || e.key === 'ArrowUp' || e.key === 'ArrowRight') send('zoom', 1);
  else if (e.key === '-' || e.key === 'ArrowDown' || e.key === 'ArrowLeft') send('zoom', -1);
  else if (e.key === '0') send('zoom', 0);
});
// With uBlock Origin as the engine, the shield opens its popup (per-site switch, counts, logger).
function openShields(btn) {
  if (S && S.uboId && window.browserAction) {
    const r = btn.getBoundingClientRect();
    window.browserAction.activate('_self', { eventType: 'click', extensionId: S.uboId, tabId: S.activeWcId,
      alignment: 'bottom left', anchorRect: { x: r.left, y: r.top, width: r.width, height: r.height } });
  } else send('site-shields');
}
function uboBlocked() {
  if (!S || !S.uboId || !window.browserAction) return '';
  const a = window.browserAction.getAction(S.uboId);
  const t = a && a.tabs && a.tabs[S.activeWcId];
  return (t && t.text) || '';
}
let actRaf = 0;
if (window.browserAction) window.browserAction.addEventListener('update', () => { if (S && !actRaf) actRaf = requestAnimationFrame(() => { actRaf = 0; renderAddr(); }); });
$('#a-shield').onclick = (e) => openShields(e.currentTarget);
document.addEventListener('dblclick', (e) => { if (e.target.closest('#titlebar') && !e.target.closest('button, #addr')) send('win', 'max'); });
document.querySelectorAll('[data-win]').forEach(b => b.onclick = () => send('win', b.dataset.win));
// Right-click the close button: Close window or Quit Drift (quits even with Stay ready on).
document.querySelectorAll('[data-win=close]').forEach(b => b.oncontextmenu = (e) => { e.preventDefault(); send('win', 'closemenu'); });
// + : the command bar (or the homepage, if you chose that in Settings). Middle- or right-click:
// always a blank homepage tab.
$('#btn-newtab').onclick = () => S && S.settings && S.settings.homeNewTab ? send('home-tab') : openPalette(true);
$('#btn-newtab').addEventListener('auxclick', (e) => { if (e.button === 1) { e.preventDefault(); send('home-tab'); } });
$('#btn-newtab').addEventListener('contextmenu', (e) => { e.preventDefault(); send('home-tab'); });
$('#urlbar').onclick = (e) => { if (!e.target.closest('#btn-shield')) { morphFrom = $('#urlbar'); openPalette(false); } };
$('#btn-shield').onclick = (e) => openShields(e.currentTarget);
let bmSources = null;
$('#btn-settings').onclick = async () => {
  togglePanel('settings');
  if (bmSources === null) { bmSources = await window.drift.invoke('bm-sources') || []; if (panel === 'settings') renderSettings(); }
};
$('#btn-downloads').onclick = () => { togglePanel('downloads'); if (panel === 'downloads') send('downloads-seen'); };
$('#btn-extensions').onclick = () => togglePanel('extensions');
$('#btn-volume').onclick = () => togglePanel('volume');
$('#vol-reset').onclick = () => S.tabs.filter(t => volOf(t) !== 1).forEach(t => sendVolume(t.id, 1, true));
$('#ext-store').onclick = () => send('ext-store');
$('#dl-folder').onclick = () => send('open-downloads-folder');
document.querySelectorAll('[data-close]').forEach(b => b.onclick = () => togglePanel(null));
document.addEventListener('dblclick', (e) => { if (e.target.closest('.topbar') && !e.target.closest('button')) send('win', 'max'); });

function togglePanel(name) {
  if (name && S && S.settings.sidebarRail) send('set', 'sidebarRail', false);  // panels need the full sidebar
  panel = panel === name ? null : name;
  $('#main-panel').hidden = panel !== null;
  $('#settings-panel').hidden = panel !== 'settings';
  $('#downloads-panel').hidden = panel !== 'downloads';
  $('#extensions-panel').hidden = panel !== 'extensions';
  $('#volume-panel').hidden = panel !== 'volume';
  $('#passwords-panel').hidden = panel !== 'passwords';
  if (panel === 'passwords') { send('pw-list'); openPw = null; }
  $('#forms-panel').hidden = panel !== 'forms';
  if (panel === 'forms') { send('af-list'); openAf = null; }
  volKey = '';
  if (panel === 'extensions') send('ext-list');
  render();
  slidePanel();
}

// Peek: reveal a floating sidebar when the mouse touches the left edge
$('#edge').addEventListener('mouseenter', () => send('overlay', 'peek'));
$('#sidebar').addEventListener('mouseleave', (e) => {
  if (S && S.overlay === 'peek' && !e.relatedTarget) send('overlay', null);
});
document.documentElement.addEventListener('mouseleave', () => { if (S && (S.overlay === 'peek' || S.overlay === 'peektop')) send('overlay', null); });

// Sidebar resizing
$('#resizer').addEventListener('mousedown', (e) => {
  e.preventDefault();
  let raf = 0;
  const move = (ev) => { cancelAnimationFrame(raf); raf = requestAnimationFrame(() => send('sidebar-width', ev.clientX)); };
  const up = () => { window.removeEventListener('mousemove', move); window.removeEventListener('mouseup', up); };
  window.addEventListener('mousemove', move);
  window.addEventListener('mouseup', up);
});

// ---------------------------------------------------------------------- command palette
// Bring up an overlay without a flash: the UI layer moves above the page when the overlay
// opens, so first draw the see-through hole over the page area (and hide the page frame),
// wait for that frame to be painted, and only then ask for the layer to come up.
let pendingOverlay = null;
function raiseOverlay(mode) {
  pendingOverlay = { mode, at: Date.now() };
  if (S) S.overlay = mode;
  document.body.classList.add('over-palette');
  applyHole();
  // Only if it's still wanted: closing within these two frames (a mouse brushing past the
  // rail) must not raise an invisible layer over the page afterwards.
  const req = pendingOverlay;
  requestAnimationFrame(() => requestAnimationFrame(() => { if (pendingOverlay === req) send('overlay', mode); }));
}
// Safety net: if Drift ever has an overlay up that isn't actually showing, the sidebar layer
// would sit over the page and swallow every click and scroll. Put the page back on top.
function overlayVisible(mode) {
  switch (mode) {
    case 'railpeek': return document.body.classList.contains('rail-open');
    case 'extmenu': return !$('#extmenu-wrap').hidden;
    case 'siteinfo': return !$('#siteinfo-wrap').hidden;
    case 'dlmenu': return !$('#dlmenu-wrap').hidden;
    case 'bmpop': return !$('#bmpop-wrap').hidden;
    case 'zoompop': return !$('#zoompop-wrap').hidden;
    case 'tweakpop': return !$('#tweakpop-wrap').hidden;
    case 'castpop': return !$('#castpop-wrap').hidden;
    case 'ask': return !$('#ask-wrap').hidden;
    default: return true;   // palette, modal and peek are drawn straight from the state
  }
}
let staleCheck = 0;
function checkStaleOverlay() {
  clearTimeout(staleCheck);
  staleCheck = setTimeout(() => {
    if (!S || !S.overlay || pendingOverlay || overlayVisible(S.overlay)) return;
    pendingOverlay = null;
    send('overlay', null, S.overlay === 'railpeek');
  }, 120);
}
function openPalette(newTab, anchored) {
  paletteMode = null;
  preparePalette(newTab, anchored);
  raiseOverlay('palette');
  const from = morphFrom; morphFrom = null;
  if (from) morphPalette(from);
}
// The command bar in "Add an Essential" mode: type a site, or pick an open tab, a bookmark or
// a recent site; the pick is added to Essentials instead of opened.
let paletteMode = null;
function openEssentialsPicker() {
  paletteMode = 'ess';
  preparePalette(false, false);
  const inp = $('#p-input');
  inp.placeholder = 'Add an Essential: type a site, or pick one below';
  inp.value = '';
  updatePalette();
  raiseOverlay('palette');
}
// anchored = drop down from the toolbar address field instead of the centered command bar
function preparePalette(newTab, anchored) {
  paletteNewTab = newTab;
  paletteAnchored = !!anchored && !!(S && S.settings.titleBar) && !(lastLayout && lastLayout.fullscreen);
  const wrap = $('#palette-wrap'), pal = $('#palette');
  wrap.classList.toggle('anchored', paletteAnchored);
  if (paletteAnchored) {
    const r = $('#addr').getBoundingClientRect();
    Object.assign(pal.style, { left: (r.left - 4) + 'px', top: (r.top - 4) + 'px', width: (r.width + 8) + 'px' });
  } else Object.assign(pal.style, { left: '', top: '', width: '' });
  const inp = $('#p-input');
  inp.placeholder = newTab ? 'Search or enter address — opens in a new tab' : 'Search or enter address';
  inp.value = !newTab && S && !isInternal(S.nav.url) ? S.nav.url : '';
  $('#palette-wrap').hidden = false;
  setTimeout(() => { inp.focus(); inp.select(); }, 0);
  updatePalette();
}
function closePalette() { pendingOverlay = null; send('overlay', null); }

function looksLikeUrl(t) {
  // An IP address (a router's page, like 192.168.1.1, or a server on your network) opens it.
  return /^(https?|file|drift|about):/i.test(t) || /^localhost(:\d+)?/i.test(t) || /^\d{1,3}(\.\d{1,3}){3}(:\d+)?([/?#]\S*)?$/.test(t) ||
    (!/\s/.test(t) && /^[^\s/]+\.[a-z]{2,}(:\d+)?([/?#].*)?$/i.test(t));
}

let seq = 0;
// Inline autocomplete: after typing (not deleting), the best match from history fills in
// after the caret, selected, so Enter goes there and typing on replaces it.
let typedText = null;      // what the user actually typed while a completion is shown
async function updatePalette(completeInline) {
  const input = $('#p-input');
  const q = input.value.trim();
  const my = ++seq;
  const engine = S ? S.engines[S.settings.searchEngine] : 'the web';
  const baseFor = (text, typed) => {
    const b = [];
    if (paletteMode === 'ess') {
      const cur = S && S.tabs.find(t => t.id === S.activeId);
      if (!text && cur && !cur.pinned && /^(https?|file):/i.test(cur.url)) b.push({ kind: 'cur', id: cur.id, url: cur.url, title: tabTitle(cur), sub: 'This tab' });
      if (text) b.push({ kind: 'go', text, title: looksLikeUrl(text) || /^[a-z0-9-]+$/i.test(text) ? text.replace(/^https?:\/\//, '') + (/^[a-z0-9-]+$/i.test(text) ? '.com' : '') : text, sub: 'Add this site' });
      return b;
    }
    if (text) {
      if (looksLikeUrl(text)) b.push({ kind: 'go', text, title: text, sub: 'Open address' });
      b.push({ kind: 'search', text: typed, title: typed, sub: `Search ${engine}` });
    }
    return b;
  };
  renderPalette(baseFor(q, q), null);
  // Your tabs, bookmarks and history first (instant); the web's search suggestions join after.
  const remote = paletteMode === 'ess' || q.length < 2 ? null : window.drift.suggestRemote(q);
  const r = await window.drift.suggest(q);
  if (my !== seq) return;
  const inline = r && r.inline;
  let base = baseFor(q, q);
  if (completeInline && inline && input.value === q && input.selectionStart === q.length && inline.toLowerCase().startsWith(q.toLowerCase())) {
    input.value = q + inline.slice(q.length);
    input.setSelectionRange(q.length, input.value.length);
    typedText = q;
    paletteSel = 0;
    base = baseFor(input.value, q);
  }
  renderPalette(base, r);
  if (!remote) return;
  const searches = await remote;
  if (my !== seq || !searches || !searches.length) return;
  renderPalette(base, { ...r, searches });
}

function renderPalette(base, r) {
  const items = [...base];
  const groups = [];
  if (r) {
    const tabs = (r.items || []).filter(i => i.kind === 'tab' && !(paletteMode === 'ess' && S && (S.tabs.find(t => t.id === i.id) || {}).pinned));
    const hist = (r.items || []).filter(i => i.kind === 'history');
    const bms = (r.items || []).filter(i => i.kind === 'bookmark');
    const searches = paletteMode === 'ess' ? [] : (r.searches || []).map(s => ({ kind: 'search', text: s, title: s, sub: '' }));
    if (searches.length) items.push(...searches);
    if (tabs.length) { groups.push([items.length, 'Open tabs']); items.push(...tabs.map(t => ({ ...t, kind: 'tab' }))); }
    if (bms.length) { groups.push([items.length, 'Bookmarks']); items.push(...bms); }
    if (hist.length) { groups.push([items.length, base.length ? 'History' : 'Recent']); items.push(...hist); }
  }
  // Rows arriving above the one you've moved to (web suggestions come in late) keep it selected.
  const was = paletteItems[paletteSel], key = (it) => it ? it.kind + '|' + (it.id || it.url || it.text || '') : '';
  if (was && paletteSel > 0) { const j = items.findIndex(it => key(it) === key(was)); if (j >= 0) paletteSel = j; }
  paletteItems = items;
  paletteSel = Math.min(paletteSel, Math.max(0, items.length - 1));
  if (!base.length && paletteSel === 0 && !items.length) paletteSel = 0;
  const html = [];
  items.forEach((it, i) => {
    const g = groups.find(([at]) => at === i); if (g) html.push(`<div class="p-sep">${g[1]}</div>`);
    let ic, title, sub, badge = '';
    if (it.kind === 'cur') { ic = icon('tab'); title = it.title; sub = hostOf(it.url); badge = 'This tab'; }
    else if (it.kind === 'go') { ic = icon('globe'); title = it.title; sub = it.sub; }
    else if (it.kind === 'search') { ic = icon('search'); title = it.title; sub = it.sub; }
    else if (it.kind === 'tab') { ic = icon('tab'); title = it.title; sub = hostOf(it.url); badge = paletteMode === 'ess' ? 'Open tab' : 'Switch to tab'; }
    else if (it.kind === 'bookmark') { ic = icon('star'); title = it.title; sub = it.url.replace(/^https?:\/\/(www\.)?/, ''); }
    else { ic = icon('clock'); title = it.title; sub = it.url.replace(/^https?:\/\/(www\.)?/, ''); }
    html.push(`<div class="pr ${i === paletteSel ? 'sel' : ''}" data-i="${i}"><span class="pi">${ic}</span>
      <span class="pt"><b>${esc(title)}</b><span>${esc(sub)}</span></span>${badge ? `<span class="badge">${badge}</span>` : ''}${paletteMode === 'ess' ? `<span class="badge add">${icon('plus', 11)} Add</span>` : ''}</div>`);
  });
  $('#p-results').innerHTML = html.join('');
  // New rows drop in one after another; rows already showing stay still while you type.
  const keys = items.map(key), fresh = motionOK() ? keys.map((k, i) => palKeys.has(k) ? -1 : i).filter(i => i >= 0) : [];
  palKeys = new Set(keys);
  fresh.slice(0, 10).forEach((i, n) => { const row = $('#p-results').querySelector(`.pr[data-i="${i}"]`); if (row) row.animate([{ opacity: 0, transform: 'translateY(-5px)' }, { opacity: 1, transform: 'none' }], { duration: 200, delay: n * 22, easing: 'cubic-bezier(.2,.8,.3,1)', fill: 'backwards' }); });
  if ($('#p-input').value.trim()) warm(paletteItems[paletteSel]);
}

function runItem(it, forceNew) {
  if (!it) return;
  if (paletteMode === 'ess') {
    if (it.kind === 'cur' || it.kind === 'tab') send('ess-add', { tabId: it.id });
    else send('ess-add', it.kind === 'go' ? it.text : it.url);
    paletteMode = null; return;
  }
  const newTab = paletteNewTab || forceNew;
  if (it.kind === 'tab') send('switch-to', it.id);
  else if (it.kind === 'go') send('navigate', it.text, newTab);
  else if (it.kind === 'search') send('navigate', '?' + it.text, newTab);
  else send('navigate', it.url, newTab);
}

// Copying the page address from the address bar: without its tracking parameters.
$('#p-input').addEventListener('copy', (e) => {
  const inp = e.target, v = inp.value;
  if (!S || !S.settings.cleanLinks || paletteMode || inp.selectionStart !== 0 || inp.selectionEnd !== v.length || !/^https?:\/\//i.test(v)) return;
  e.preventDefault(); e.clipboardData.setData('text/plain', window.cleanUrl(v));
});
$('#p-input').addEventListener('input', (e) => {
  paletteSel = 0; typedText = null;
  updatePalette(/^insert(Text|CompositionText)?$/.test(e.inputType || '') && !/\s/.test($('#p-input').value));
});
$('#p-input').addEventListener('keydown', (e) => {
  if (e.key === 'ArrowDown') { e.preventDefault(); paletteSel = Math.min(paletteSel + 1, paletteItems.length - 1); highlight(); }
  else if (e.key === 'ArrowUp') { e.preventDefault(); paletteSel = Math.max(paletteSel - 1, 0); highlight(); }
  else if (e.key === 'Enter') {
    e.preventDefault();
    const q = $('#p-input').value.trim();
    // Ctrl+Enter: "example" → www.example.com (like Chrome).
    if (e.ctrlKey && /^[a-z0-9-]+$/i.test(q) && paletteMode !== 'ess') { send('navigate', `www.${q}.com`, paletteNewTab || e.altKey); return; }
    const it = paletteItems[paletteSel];
    if (!q && !it) { if (paletteNewTab) send('navigate', '', true); closePalette(); return; }
    if (!it && paletteMode === 'ess') { if (q) send('ess-add', q); paletteMode = null; }
    else if (!it) send('navigate', q, paletteNewTab || e.altKey);
    else runItem(it, e.altKey);
  } else if (e.key === 'Escape') {
    e.preventDefault();
    const inp = $('#p-input');
    if (typedText !== null && inp.selectionEnd > inp.selectionStart) { inp.value = typedText; typedText = null; paletteSel = 0; updatePalette(false); return; }
    closePalette();
  }
});
function highlight() {
  const old = document.querySelector('.pr.sel');
  document.querySelectorAll('.pr').forEach(el => el.classList.toggle('sel', Number(el.dataset.i) === paletteSel));
  const sel = document.querySelector('.pr.sel'); if (sel) sel.scrollIntoView({ block: 'nearest' });
  if (old && sel && old !== sel) glideSel(old, sel);
  warm(paletteItems[paletteSel]);
}
// Open a connection to where the highlighted suggestion or hovered bookmark leads, so the page
// starts loading sooner if it's picked (Chrome does the same).
let warmTimer = 0;
function warm(it) {
  clearTimeout(warmTimer);
  if (!it) return;
  const target = it.kind === 'go' ? it.text : it.kind === 'search' ? '?' + it.text : it.url;
  if (!target || it.kind === 'tab') return;
  warmTimer = setTimeout(() => send('preconnect', target), 80);
}
$('#p-results').addEventListener('mousemove', (e) => {
  const el = e.target.closest('.pr'); if (!el) return;
  const i = Number(el.dataset.i); if (i !== paletteSel) { paletteSel = i; highlight(); }
});
$('#p-results').addEventListener('click', (e) => {
  const el = e.target.closest('.pr'); if (!el) return;
  runItem(paletteItems[Number(el.dataset.i)], e.altKey || e.ctrlKey);
});
$('#palette-wrap').addEventListener('mousedown', (e) => { if (e.target.id === 'palette-wrap') closePalette(); });

// ---------------------------------------------------------------------- find bar
let findTimer;
$('#find-input').addEventListener('input', () => {
  clearTimeout(findTimer);
  findTimer = setTimeout(() => send('find', $('#find-input').value, true, false), 80);
});
$('#find-input').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') { e.preventDefault(); send('find', $('#find-input').value, !e.shiftKey, true); }
  if (e.key === 'Escape') { e.preventDefault(); send('find-close'); }
});
$('#find-next').onclick = () => send('find', $('#find-input').value, true, true);
$('#find-prev').onclick = () => send('find', $('#find-input').value, false, true);
$('#find-close').onclick = () => send('find-close');
function placeFind() {
  const f = $('#findbar');
  f.style.left = content.x + 'px';
  f.style.width = Math.min(460, content.width) + 'px';
  f.style.left = (content.x + content.width - Math.min(460, content.width)) + 'px';
  f.style.top = (content.y - 42) + 'px';
}

// ---------------------------------------------------------------------- settings
const ACCENTS = ['#ff6a3d', '#f43f5e', '#ec4899', '#a855f7', '#6366f1', '#3b82f6', '#06b6d4', '#10b981', '#84cc16', '#eab308'];

let rangeHeld = false;
document.addEventListener('pointerup', () => { rangeHeld = false; }, true);
function renderSettings() {
  if (rangeHeld) return;   // don't redraw under a slider that's being dragged
  if (document.activeElement && /^(bs|bl)-text$/.test(document.activeElement.id)) return;   // or under typing
  const s = S.settings;
  const sw = (key, on) => `<button class="switch ${on ? 'on' : ''}" data-set="${key}" data-val="${!on}"></button>`;
  // Built as text and only redrawn when it changed: a redraw on every update (many a second
  // while pages load) closed open drop-downs and lost hover.
  setHTML($('#settings-body'), `
    <div class="group"><h4>Search</h4>
      <div class="row"><span class="lbl">Search engine</span>
        <select data-sel="searchEngine">${Object.entries(S.engines).map(([k, n]) => `<option value="${k}" ${k === s.searchEngine ? 'selected' : ''}>${n}</option>`).join('')}</select></div>
      <div class="row"><span class="lbl">Search suggestions<small>From DuckDuckGo as you type</small></span>${sw('suggestions', s.suggestions)}</div>
    </div>
    <div class="group"><h4>AI</h4>
      <div class="row"><span class="lbl">AI panel<small>Summarize pages and ask questions with Ollama on your own PC · Ctrl+Alt+I, or right-click a page</small></span><button class="mini" id="open-ai">Open</button></div>
      <div class="row"><span class="lbl">Translate pages into<small>Right-click a page → "Translate page" (uses the AI panel's model)</small></span><input class="mini-in" id="tr-lang" value="${esc(s.translateTo || 'English')}" spellcheck="false" maxlength="40"></div>
      <div class="row col"><span class="lbl">Ollama address<small>Where Ollama runs (normally on this PC)</small></span><input class="mini-in wide" id="ai-url" value="${esc(s.aiUrl || 'http://127.0.0.1:11434')}" spellcheck="false"></div>
    </div>
    <div class="group"><h4>Appearance</h4>
      <div class="row"><span class="lbl">Theme</span><div class="seg">
        ${['system', 'dark', 'light'].map(t => `<button class="${s.theme === t ? 'on' : ''}" data-set="theme" data-val="${t}">${t[0].toUpperCase() + t.slice(1)}</button>`).join('')}</div></div>
      <div class="row col"><span class="lbl">Colour theme<small>${S.themeInfo && S.themeInfo.palette === 'windows' ? 'Following your Windows accent colour and wallpaper' : 'Tints Drift and sets the accent colour (you can change the accent after)'}</small></span>
        <div class="palettes">${(S.palettes || []).map(p => {
          const tint = p.id === 'windows' ? null : p.tint, a = p.accent || (S.themeInfo && S.themeInfo.palette === 'windows' ? S.themeInfo.accent : '#888');
          const bg = tint ? (S.dark ? `hsl(${tint.h} ${Math.round(tint.s * .55)}% 14%)` : `hsl(${tint.h} ${Math.round(tint.s * .6)}% 88%)`) : (S.dark ? '#26262c' : '#e2e2e8');
          return `<button class="pal ${(S.themeInfo ? S.themeInfo.palette : 'default') === p.id ? 'on' : ''}" data-set="palette" data-val="${p.id}" title="${esc(p.name)}" style="--pb:${bg};--pa:${a}">${p.id === 'windows' ? icon('palette', 14) : ''}<span>${esc(p.name)}</span></button>`;
        }).join('')}</div></div>
      <div class="row"><span class="lbl">Pages<small>${s.pageStyle === 'floating' ? 'A gap and rounded corners around the page, like Zen and Arc' : 'The page runs to the window\'s edges'}</small></span><div class="seg">
        <button class="${s.pageStyle !== 'floating' ? 'on' : ''}" data-set="pageStyle" data-val="flush">Edge to edge</button><button class="${s.pageStyle === 'floating' ? 'on' : ''}" data-set="pageStyle" data-val="floating">Floating</button></div></div>
      ${s.pageStyle === 'floating' ? `<div class="row" style="display:block"><span class="lbl">Corner rounding</span>
        <div class="range-row"><input type="range" min="0" max="20" step="1" value="${s.corners}" data-range="corners" data-scale="1"><span class="val">${s.corners}px</span></div></div>` : ''}
      ${S.platform === 'win32' ? `<div class="row"><span class="lbl">See-through background<small>Windows 11: your desktop shows through the sidebar and toolbar, blurred (Mica). Pages stay solid.</small></span>${sw('mica', s.mica)}</div>` : ''}
      <div class="row"><span class="lbl">Font</span><select data-sel="uiFont">${Object.entries(UI_FONTS).map(([k, [n]]) => `<option value="${k}" ${k === (s.uiFont || 'default') ? 'selected' : ''}>${n}</option>`).join('')}</select></div>
      <div class="row"><span class="lbl">Tab size</span><div class="seg">
        ${[['compact', 'Compact'], ['normal', 'Normal'], ['roomy', 'Roomy']].map(([k, n]) => `<button class="${(s.tabSize || 'normal') === k ? 'on' : ''}" data-set="tabSize" data-val="${k}">${n}</button>`).join('')}</div></div>
      <div class="row"><span class="lbl">Site colour<small>A soft glow in the corner of the sidebar takes the colour of the site you're on</small></span>${sw('siteGlow', s.siteGlow !== false)}</div>
      <div class="row"><span class="lbl">Animations<small>Tabs gliding into place, the bookmark star popping, downloads flying to their button, hidden items turning to dust</small></span>${sw('motion', s.motion !== false)}</div>
      <div class="row"><span class="lbl">Page scrollbars<small>${s.scrollbars === 'hidden' ? 'Hidden; scroll with the wheel, touchpad or keys' : s.scrollbars === 'system' ? 'Windows\' own scrollbars' : 'Slim and rounded; takes your accent colour when you grab it'}</small></span><div class="seg">
        ${[['drift', 'Drift'], ['hidden', 'Hidden'], ['system', 'Windows']].map(([k, n]) => `<button class="${(s.scrollbars || 'drift') === k ? 'on' : ''}" data-set="scrollbars" data-val="${k}">${n}</button>`).join('')}</div></div>
      <div class="row"><span class="lbl">New tabs open your homepage<small>+ and Ctrl+T open the homepage instead of the command bar (Ctrl+Alt+T always does)</small></span>${sw('homeNewTab', s.homeNewTab)}</div>
      <div class="row"><span class="lbl">Compact mode<small>The page fills the window; the sidebar and toolbar slide in at the edges · Ctrl+Alt+C</small></span>${sw('compact', s.compact)}</div>
      <div class="row"><span class="lbl">Top toolbar<small>Address bar, window buttons and a drag area at the top</small></span>${sw('titleBar', s.titleBar)}</div>
      <div class="row"><span class="lbl">Bookmarks bar<small>${s.titleBar ? 'Under the address bar' : 'Needs the top toolbar'} · Ctrl+Shift+B</small></span>${sw('bookmarksBar', s.bookmarksBar)}</div>
      <div class="row"><span class="lbl">Icon-only sidebar<small>Or drag the sidebar's edge all the way in</small></span>${sw('sidebarRail', s.sidebarRail)}</div>
      <div class="row"><span class="lbl">Force dark pages<small>Darkens sites that don't have a dark theme. Turn it off for one site with the moon in the address bar.</small></span>${sw('forceDark', s.forceDark)}</div>
      ${s.forceDark && s.forceDarkOff.length ? `<div class="row" style="display:block"><span class="lbl">Force dark off on<small>Click × to darken these sites again</small></span>
        <div class="chips">${s.forceDarkOff.map(h => `<span class="chip">${esc(h)}<button data-undark="${esc(h)}">${icon('x', 11)}</button></span>`).join('')}</div></div>` : ''}
      <div class="row" style="display:block"><span class="lbl">Wallpaper<small>Shows behind the sidebar and toolbar${s.wallpaperNewTab ? ' and on new tabs' : ''}</small></span>
        <div class="wp-grid">
          <button class="wp-sw none ${!s.wallpaper ? 'on' : ''}" data-wp="" title="No wallpaper (accent glow)">None</button>
          ${S.wallpapers.map(w => `<button class="wp-sw ${s.wallpaper === 'builtin:' + w.id ? 'on' : ''}" data-wp="builtin:${w.id}" title="${esc(w.name)}" style="background:${w.css}"><span class="n">${esc(w.name)}</span></button>`).join('')}
          ${s.wallpaper.startsWith('file:') ? `<button class="wp-sw on" data-wp="${esc(s.wallpaper)}" title="Your image" style="background:${S.wallpaperCss}"><span class="n">Your image</span></button>` : ''}
          <button class="wp-sw add" id="wp-choose" title="Use an image from your PC">${icon('image', 18)}</button>
          ${S.desktopWallpaper ? `<button class="wp-sw add" id="wp-desktop" title="Use your Windows desktop wallpaper">${icon('desktop', 18)}</button>` : ''}
        </div></div>
      ${s.wallpaper ? `
      <div class="row" style="display:block"><span class="lbl">Dim</span>
        <div class="range-row"><input type="range" min="0" max="85" step="5" value="${Math.round(s.wallpaperDim * 100)}" data-range="wallpaperDim" data-scale="100"><span class="val">${Math.round(s.wallpaperDim * 100)}%</span></div></div>
      <div class="row" style="display:block"><span class="lbl">Blur</span>
        <div class="range-row"><input type="range" min="0" max="40" step="2" value="${s.wallpaperBlur}" data-range="wallpaperBlur" data-scale="1"><span class="val">${s.wallpaperBlur}px</span></div></div>
      <div class="row"><span class="lbl">Show on new tab page</span>${sw('wallpaperNewTab', s.wallpaperNewTab)}</div>` : ''}
      <div class="row" style="flex-wrap:wrap"><span class="lbl">Accent color</span>
        <div class="swatches">${ACCENTS.map(c => `<button class="sw ${c === s.accent ? 'on' : ''}" style="background:${c};color:${c}" data-set="accent" data-val="${c}"></button>`).join('')}</div></div>
      <div class="row" style="display:block"><span class="lbl">Your own CSS<small>Advanced: restyle Drift's sidebar and toolbar (not web pages). Saved when you click away. Clear it to undo.</small></span>
        <textarea class="css-box" id="custom-css" spellcheck="false" placeholder="/* e.g. */\n#sidebar { padding-top: 14px; }\n.tab.active { outline: 1px solid var(--accent); }">${esc(s.customCss || '')}</textarea></div>
    </div>
    <div class="group"><h4>Shields</h4>
      <div class="row"><span class="lbl">Block ads & trackers<small>${s.shieldsEngine === 'ubo' ? 'Click the shield in the address bar for per-site controls' : S.blockedTotal.toLocaleString() + ' blocked this session'}</small></span>${sw('shields', s.shields)}</div>
      <div class="row"><span class="lbl">Blocker<small>${s.shieldsEngine === 'ubo' ? 'uBlock Origin (built in): strongest blocking, works with extensions that watch network traffic' : 'Built-in: lighter on memory, but extensions that watch network traffic stop working'}</small></span>
        <div class="seg"><button class="${s.shieldsEngine === 'ubo' ? 'on' : ''}" data-set="shieldsEngine" data-val="ubo">uBlock</button><button class="${s.shieldsEngine !== 'ubo' ? 'on' : ''}" data-set="shieldsEngine" data-val="builtin">Built-in</button></div></div>
      ${S.uboId ? `<div class="row"><span class="lbl">uBlock Origin dashboard<small>Filter lists, custom rules, whitelist</small></span><button class="mini" data-uboopts>Open</button></div>` : ''}
      <div class="row"><span class="lbl">Clean links when copying<small>Removes tracking junk (utm_ tags, click IDs, share trackers) from links you copy</small></span>${sw('cleanLinks', s.cleanLinks)}</div>
      <div class="row"><span class="lbl">Block pop-ups<small>Pages can open a new tab or window only right after you click, and pop-under ads that hijack clicks are stopped</small></span>${sw('blockPopups', s.blockPopups)}</div>
      ${s.popupAllow.length ? `<div class="row" style="display:block"><span class="lbl">Pop-ups allowed on<small>Click × to block them again</small></span>
        <div class="chips">${s.popupAllow.map(h => `<span class="chip">${esc(h)}<button data-unpopup="${esc(h)}">${icon('x', 11)}</button></span>`).join('')}</div></div>` : ''}
      ${s.shieldsAllow.length ? `<div class="row" style="display:block"><span class="lbl">Shields off on<small>Click × to turn shields back on</small></span>
        <div class="chips">${s.shieldsAllow.map(h => `<span class="chip">${esc(h)}<button data-unallow="${esc(h)}">${icon('x', 11)}</button></span>`).join('')}</div></div>` : ''}
    </div>
    <div class="group"><h4>Tabs & memory</h4>
      <div class="row"><span class="lbl">Reopen tabs on startup</span>${sw('restoreTabs', s.restoreTabs)}</div>
      ${S.canBoost ? `<div class="row"><span class="lbl">Startup boost<small>Starts Drift in the background when you sign in to Windows, so it opens faster the first time. Uses some memory while it waits (about 300 MB)</small></span>${sw('startupBoost', s.startupBoost)}</div>` : ''}
      ${S.canBoost ? `<div class="row"><span class="lbl">Stay ready after closing<small>Closing Drift keeps it running in the background with its window ready, so it opens almost instantly every time, not just the first time. Your tabs go to sleep, so nothing keeps playing. Uses about 450 MB while closed. To quit fully, right-click the close button and choose Quit Drift, or press Ctrl+Shift+Q</small></span>${sw('keepRunning', s.keepRunning)}</div>` : ''}
      <div class="row"><span class="lbl">Workspaces<small>Separate sets of tabs (like Work and Personal), switched at the top of the sidebar. Essentials are shared by all of them</small></span>${sw('workspaces', s.workspaces)}</div>
      <div class="row"><span class="lbl">Tab previews<small>Rest the pointer on a tab to see its page</small></span>${sw('tabPreviews', s.tabPreviews)}</div>
      <div class="row"><span class="lbl">Sleep inactive tabs<small>Frees memory; tabs reload when you open them. With more than 10 tabs awake, ones you haven't used for 5 minutes sleep first</small></span>${sw('sleepTabs', s.sleepTabs)}</div>
      <div class="row"><span class="lbl">Share memory between tabs of the same site<small>Tabs of one site (say, several YouTube tabs) run together: much less memory with many tabs open. A busy tab can slow its neighbours on the same site, and several streams at once may stutter. Takes effect after restarting Drift</small></span>${sw('shareProcesses', s.shareProcesses)}</div>
      <div class="row"><span class="lbl">Allow WebGPU<small>For 3D and AI sites that need it. Off by default: on some PCs, setting it up for a site freezes the window for a few seconds (Twitch asks for it on every load). Takes effect after restarting Drift.</small></span>${sw('webgpu', s.webgpu)}</div>
      ${s.sleepTabs ? `<div class="row"><span class="lbl">Sleep after</span><select data-sel="sleepMinutes" data-num>
        ${[5, 10, 20, 30, 60, 120].map(m => `<option value="${m}" ${m === s.sleepMinutes ? 'selected' : ''}>${m < 60 ? m + ' min' : m / 60 + ' hr'}</option>`).join('')}</select></div>` : ''}
      <div class="row"><span class="lbl">Auto tidy old tabs<small>Tabs you haven't opened for a while move to Tidied tabs at the bottom of the tab list, with their back and forward history. Click one to bring it back. Never the tab you're on, tabs playing sound, tabs in folders, split view or the multiviewer</small></span>${sw('autoTidy', s.autoTidy)}</div>
      ${s.autoTidy ? `<div class="row"><span class="lbl">Tidy tabs not opened for</span><select data-sel="tidyHours" data-num>
        ${[[12, '12 hours'], [24, '1 day'], [72, '3 days'], [168, '1 week']].map(([h, l]) => `<option value="${h}" ${h === s.tidyHours ? 'selected' : ''}>${l}</option>`).join('')}</select></div>` : ''}
      <div class="row"><span class="lbl">Tidy now<small>Puts away tabs you haven't opened for ${({ 12: '12 hours', 24: 'a day', 72: '3 days', 168: 'a week' })[s.tidyHours] || 'a day'} straight away</small></span><button class="mini" id="tidy-now">Tidy</button></div>
    </div>
    <div class="group"><h4>Passwords</h4>
      <div class="row"><span class="lbl">Saved passwords<small>${S.passwordCount} saved · ${S.passwordsEncrypted ? 'encrypted with your Windows account' : 'encryption unavailable on this system'}</small></span><button class="mini" id="pw-manage">Manage</button></div>
      <div class="row"><span class="lbl">Offer to save passwords</span>${sw('offerPasswords', s.offerPasswords)}</div>
      <div class="row"><span class="lbl">Import passwords<small>CSV from Chrome, Edge, Firefox, Bitwarden and others</small></span><button class="mini" id="pw-import">Choose file</button></div>
      <div class="row"><span class="lbl">Export passwords<small>Saves an unencrypted .csv</small></span><button class="mini" id="pw-export">Export</button></div>
    </div>
    <div class="group"><h4>Saved forms</h4>
      <div class="row"><span class="lbl">Saved info<small>${S.formsCount || 0} saved · name, email, phone, address${S.passwordsEncrypted ? ' · encrypted with your Windows account' : ''}</small></span><button class="mini" id="af-manage">Manage</button></div>
      <div class="row"><span class="lbl">Offer to fill forms<small>Pick your info when you click into a form. Never card details</small></span>${sw('offerForms', s.offerForms)}</div>
      <div class="row"><span class="lbl">Offer to save new addresses<small>After you send one. Never in private windows</small></span>${sw('offerSaveForms', s.offerSaveForms)}</div>
    </div>
    <div class="group"><h4>Bookmarks</h4>
      <div class="row" style="display:block"><span class="lbl">Import from a browser on this PC</span>
        <div class="src-btns">${(bmSources || []).map(n => `<button data-bmsrc="${esc(n)}">${esc(n)}</button>`).join('') || '<small style="color:var(--muted)">No other browsers found</small>'}</div></div>
      <div class="row"><span class="lbl">Import from file<small>bookmarks.html from any browser</small></span><button class="mini" data-bmsrc="file">Choose file</button></div>
      <div class="row"><span class="lbl">Export bookmarks<small>As a bookmarks.html file</small></span><button class="mini" id="bm-export">Export</button></div>
    </div>
    <div class="group"><h4>Downloads</h4>
      <div class="row"><span class="lbl">Sort downloads into folders<small>Videos, Images, Music, Documents, Installers and Archives each get their own folder inside Downloads</small></span>${sw('dlSort', s.dlSort)}</div>
      <div class="row"><span class="lbl">Show downloads on Isle<small>When Isle (the Dynamic Island for Windows) is running, downloads show on it live with Pause and Cancel, then Open and Show in folder</small></span>${sw('isle', s.isle)}</div>
      <div class="row"><span class="lbl">Downloads folder</span><button class="mini" id="open-dl-folder">Open</button></div>
    </div>
    <div class="group"><h4>Privacy</h4>
      <div class="row"><span class="lbl">History<small>Everything you've searched for and the sites you've visited, by day (Ctrl+H)</small></span><button class="mini" id="open-history">Open</button></div>
      <div class="row"><span class="lbl">Find pages by their words<small>History can find a page by words that were on it, not only its title. The words stay on this PC. Mail, banking sites and private windows are left out. Turning this off deletes the words kept so far</small></span>${sw('pageWords', s.pageWords)}</div>
      <div class="row" style="display:block"><span class="lbl">Blocked sites<small>Nothing from these sites loads at all, not even inside other pages (like a video player on a stream site), so nothing from them reaches your cache. Subdomains included. One per line</small></span>
        <textarea id="bl-text" spellcheck="false" rows="4" placeholder="badsite.com" style="width:100%;box-sizing:border-box;margin-top:8px;resize:vertical;background:var(--field, rgba(127,127,127,.1));color:inherit;border:1px solid var(--line, rgba(127,127,127,.25));border-radius:8px;padding:8px;font:13px ui-monospace,Consolas,monospace">${esc((s.blockSites || []).join('\n'))}</textarea>
        <div style="display:flex;gap:8px;align-items:center;margin-top:6px"><button class="mini" id="bl-save">Save</button>${S.blockRestart ? '<button class="mini" id="bl-restart">Restart Drift</button><small style="color:var(--muted)">Pages from them are blocked now; restart to block everything else</small>' : ''}</div></div>
      <div class="row" style="display:block"><span class="lbl">No-download sites<small>You can still use these sites, but nothing downloads while you're on them or from them, even if you click a download button. Subdomains included. One per line, like site.com</small></span>
        <textarea id="bs-text" spellcheck="false" rows="4" placeholder="site.com" style="width:100%;box-sizing:border-box;margin-top:8px;resize:vertical;background:var(--field, rgba(127,127,127,.1));color:inherit;border:1px solid var(--line, rgba(127,127,127,.25));border-radius:8px;padding:8px;font:13px ui-monospace,Consolas,monospace">${esc((s.blockedSites || []).join('\n'))}</textarea>
        <div style="margin-top:6px"><button class="mini" id="bs-save">Save</button></div></div>
      <div class="row"><span class="lbl">Test Twitch<small>If Twitch won't let you follow or claim points: finds out why and offers the fix (under a minute)</small></span><button class="mini" id="tw-check">Run test</button></div>
      <button class="btn danger" id="clear-data">Clear browsing data…</button>
    </div>
    <div class="group"><h4>Keyboard shortcuts</h4><div class="kbd-list">
      <div><span>Command bar / new tab</span><span><kbd>Ctrl</kbd><kbd>T</kbd></span></div>
      <div><span>Blank homepage tab</span><span><kbd>Ctrl</kbd><kbd>Alt</kbd><kbd>T</kbd></span></div>
      <div><span>History</span><span><kbd>Ctrl</kbd><kbd>H</kbd></span></div>
      <div><span>Edit address</span><span><kbd>Ctrl</kbd><kbd>L</kbd></span></div>
      <div><span>Close tab</span><span><kbd>Ctrl</kbd><kbd>W</kbd></span></div>
      <div><span>Reopen closed tab</span><span><kbd>Ctrl</kbd><kbd>Shift</kbd><kbd>T</kbd></span></div>
      <div><span>Copy page link</span><span><kbd>Ctrl</kbd><kbd>Shift</kbd><kbd>C</kbd></span></div>
      <div><span>Hide an element on this site</span><span><kbd>Ctrl</kbd><kbd>Shift</kbd><kbd>X</kbd></span></div>
      <div><span>Mute / unmute tab</span><span><kbd>Ctrl</kbd><kbd>M</kbd></span></div>
      <div><span>Move tab up / down</span><span><kbd>Ctrl</kbd><kbd>Shift</kbd><kbd>PgUp</kbd> <kbd>PgDn</kbd></span></div>
      <div><span>Close window</span><span><kbd>Ctrl</kbd><kbd>Shift</kbd><kbd>W</kbd></span></div>
      <div><span>Side panel</span><span><kbd>Ctrl</kbd><kbd>Alt</kbd><kbd>P</kbd></span></div>
      <div><span>AI panel</span><span><kbd>Ctrl</kbd><kbd>Alt</kbd><kbd>I</kbd></span></div>
      <div><span>Next / previous tab</span><span><kbd>Ctrl</kbd><kbd>Tab</kbd></span></div>
      <div><span>Jump to tab 1–9</span><span><kbd>Ctrl</kbd><kbd>1</kbd>…<kbd>9</kbd></span></div>
      <div><span>Find on page</span><span><kbd>Ctrl</kbd><kbd>F</kbd></span></div>
      <div><span>Downloads</span><span><kbd>Ctrl</kbd><kbd>J</kbd></span></div>
      <div><span>New window</span><span><kbd>Ctrl</kbd><kbd>N</kbd></span></div>
      <div><span>New private window</span><span><kbd>Ctrl</kbd><kbd>Shift</kbd><kbd>N</kbd></span></div>
      <div><span>Open a file</span><span><kbd>Ctrl</kbd><kbd>O</kbd></span></div>
      <div><span>Back / forward</span><span><kbd>Alt</kbd><kbd>←</kbd> <kbd>→</kbd></span></div>
      <div><span>Preview a link (Glance)</span><span><kbd>Alt</kbd>+click</span></div>
      <div><span>Compact mode</span><span><kbd>Ctrl</kbd><kbd>Alt</kbd><kbd>C</kbd></span></div>
      <div><span>Hide / show sidebar</span><span><kbd>Ctrl</kbd><kbd>Alt</kbd><kbd>S</kbd></span></div>
      <div><span>Bookmark page</span><span><kbd>Ctrl</kbd><kbd>D</kbd></span></div>
      <div><span>Show bookmarks bar</span><span><kbd>Ctrl</kbd><kbd>Shift</kbd><kbd>B</kbd></span></div>
      <div><span>Zoom</span><span><kbd>Ctrl</kbd><kbd>+</kbd> <kbd>−</kbd> <kbd>0</kbd></span></div>
      <div><span>Developer tools</span><span><kbd>F12</kbd></span></div>
    </div></div>
    <div class="group"><h4>About</h4>
      <div class="row"><span class="lbl">Drift ${esc(S.appVersion)}<small>${({
          checking: 'Checking for updates…',
          downloading: `Downloading ${esc(S.update.version)}… ${S.update.percent ? S.update.percent + '%' : ''}`,
          ready: `Version ${esc(S.update.version)} is ready to install`,
          none: "You're up to date",
          error: `Couldn't update (${esc(S.update.why || 'unexpected error')}) — try again`,
          portable: 'Portable version — install Drift to get automatic updates' })[S.update.status] || 'Updates download automatically'} · Chromium ${esc(S.chrome || '')}</small></span>
        ${S.update.status === 'ready' ? `<button class="mini accent" id="upd-install">Restart to update</button>`
          : S.update.status === 'checking' || S.update.status === 'downloading' ? `<button class="mini" disabled>${S.update.status === 'checking' ? 'Checking…' : 'Downloading…'}</button>`
          : S.update.status !== 'portable' ? `<button class="mini" id="upd-check">Check for updates</button>` : ''}</div>
      ${S.defaultBrowser && S.defaultBrowser !== 'unknown' ? `<div class="row"><span class="lbl">Default browser<small>${S.defaultBrowser === 'yes' ? 'Drift opens links from other apps' : 'Pick Drift under Web browser in Windows Settings'}</small></span>${S.defaultBrowser === 'yes' ? '<span class="mini-ok">✓ Default</span>' : '<button class="mini accent" id="default-browser">Make default</button>'}</div>` : ''}
      <div class="row"><span class="lbl">What's new<small>Changes in recent updates</small></span><button class="mini" id="whats-new">Open</button></div>
    </div>`);
  filterSettings();
  pickPop();
}
// Settings search: shows only the rows (and shortcuts) that mention what you type.
function filterSettings() {
  const q = ($('#set-q').value || '').trim().toLowerCase();
  const body = $('#settings-body');
  const hit = (el) => !q || el.textContent.toLowerCase().includes(q);
  for (const g of body.querySelectorAll('.group')) {
    const titleHit = !!q && ((g.querySelector('h4') || {}).textContent || '').toLowerCase().includes(q);
    let any = false;
    for (const el of g.querySelectorAll(':scope > :not(h4)')) {
      if (el.classList.contains('kbd-list')) {
        let n = 0; for (const k of el.children) { k.hidden = !(titleHit || hit(k)); if (!k.hidden) n++; }
        el.hidden = n === 0; if (n) any = true; continue;
      }
      const was = el.hidden; el.hidden = !(titleHit || hit(el)); if (!el.hidden) any = true;
      if (was && !el.hidden && motionOK()) el.animate([{ opacity: 0, transform: 'translateY(4px)' }, { opacity: 1, transform: 'none' }], { duration: 180, easing: 'ease-out' });   // rows that match your search ease back in
    }
    g.hidden = !any;
  }
  const none = !!q && ![...body.querySelectorAll('.group')].some(g => !g.hidden);
  let empty = body.querySelector('.set-empty');
  if (none && !empty) { empty = document.createElement('div'); empty.className = 'empty set-empty'; body.appendChild(empty); }
  if (empty) { empty.hidden = !none; empty.textContent = none ? `No settings match “${q}”` : ''; }
}
$('#set-q').addEventListener('input', filterSettings);
$('#set-q').addEventListener('keydown', (e) => { if (e.key === 'Escape' && e.target.value) { e.stopPropagation(); e.target.value = ''; filterSettings(); } });
$('#settings-body').addEventListener('click', (e) => {
  const b = e.target.closest('[data-set]');
  if (b) {
    let v = b.dataset.val;
    if (v === 'true' || v === 'false') v = v === 'true';
    send('set', b.dataset.set, v);
  }
  const u = e.target.closest('[data-unallow]'); if (u) send('remove-allow', u.dataset.unallow);
  const up = e.target.closest('[data-unpopup]'); if (up) send('popup-unallow', up.dataset.unpopup);
  const ud = e.target.closest('[data-undark]'); if (ud) send('undark', ud.dataset.undark);
  const src = e.target.closest('[data-bmsrc]'); if (src) send('bm-import', src.dataset.bmsrc);
  if (e.target.id === 'clear-data') send('clear-data');
  if (e.target.id === 'tidy-now') send('tidy-now');
  if (e.target.id === 'tw-check') send('tw-check');
  if (e.target.id === 'bs-save') send('blocked-sites', $('#bs-text').value);
  if (e.target.id === 'bl-save') send('block-sites', $('#bl-text').value);
  if (e.target.id === 'bl-restart') send('relaunch');
  if (e.target.id === 'upd-check') send('update-check');
  if (e.target.id === 'whats-new') { send('whats-new'); togglePanel(null); }
  if (e.target.id === 'open-history') { send('open-history'); togglePanel(null); }
  if (e.target.id === 'open-ai') { send('ai-toggle'); togglePanel(null); }
  if (e.target.id === 'open-dl-folder') send('open-downloads-folder');
  if (e.target.id === 'default-browser') send('default-browser');
  if (e.target.id === 'upd-install') send('update-install');
  if (e.target.closest('[data-uboopts]')) send('ext-options', S.uboId);
  if (e.target.id === 'pw-manage') togglePanel('passwords');
  if (e.target.id === 'af-manage') togglePanel('forms');
  if (e.target.id === 'pw-import') send('pw-import');
  if (e.target.id === 'pw-export') send('pw-export');
  if (e.target.id === 'bm-export') send('bm-export');
  const wpb = e.target.closest('[data-wp]'); if (wpb) send('set', 'wallpaper', wpb.dataset.wp);
  if (e.target.closest('#wp-choose')) send('wp-choose');
  if (e.target.closest('#wp-desktop')) send('wp-desktop');
});
// Wallpaper sliders preview live while dragging and save when released.
$('#settings-body').addEventListener('pointerdown', (e) => { if (e.target.closest('[data-range]')) rangeHeld = true; });
$('#settings-body').addEventListener('input', (e) => {
  const r = e.target.closest('[data-range]'); if (!r) return;
  const v = Number(r.value) / Number(r.dataset.scale);
  r.nextElementSibling.textContent = r.dataset.range === 'wallpaperBlur' || r.dataset.range === 'corners' ? r.value + 'px' : r.value + '%';
  if (r.dataset.range === 'corners') setVar('--prad', r.value + 'px');
  if (r.dataset.range === 'wallpaperDim') document.documentElement.style.setProperty('--wp-dim', String(v));
  if (r.dataset.range === 'wallpaperBlur') { const wp = $('#wp'); wp.style.filter = v ? `blur(${v}px)` : ''; wp.style.inset = v ? `-${v * 2}px` : '0'; }
});
$('#settings-body').addEventListener('change', (e) => {
  const r = e.target.closest('[data-range]');
  if (r) { send('set', r.dataset.range, Number(r.value) / Number(r.dataset.scale)); return; }
  if (e.target.id === 'custom-css') { send('set', 'customCss', e.target.value); return; }
  if (e.target.id === 'tr-lang') { const v = e.target.value.trim(); if (v) send('set', 'translateTo', v.slice(0, 40)); else e.target.value = S.settings.translateTo; return; }
  if (e.target.id === 'ai-url') { const v = e.target.value.trim(); if (/^https?:\/\/[^\s/]+(:\d+)?\/?$/i.test(v)) send('set', 'aiUrl', v.replace(/\/$/, '')); else e.target.value = S.settings.aiUrl; return; }
  const s = e.target.closest('[data-sel]'); if (!s) return;
  send('set', s.dataset.sel, 'num' in s.dataset ? Number(s.value) : s.value);
});

// ---------------------------------------------------------------------- downloads
function fmtBytes(n) {
  if (!n) return '0 B';
  const u = ['B', 'KB', 'MB', 'GB']; let i = 0;
  while (n >= 1024 && i < 3) { n /= 1024; i++; }
  return `${n.toFixed(n >= 10 || i === 0 ? 0 : 1)} ${u[i]}`;
}
// The toolbar button (shown while downloading, and until you've seen a finished download) and
// the sidebar button both get a progress ring and a dot: pulsing while downloading, green when done.
let dlLastCount = -1; const dlSeenIds = new Set();
function renderDownloadIndicators() {
  const ds = S.downloads || [];
  const active = ds.filter(d => d.state === 'progressing');
  const unseen = ds.some(d => !d.seen && d.state === 'completed');
  const known = active.filter(d => d.total > 0);
  const pct = known.length ? Math.round(known.reduce((a, d) => a + d.received, 0) / known.reduce((a, d) => a + d.total, 0) * 100) : 0;
  const tb = $('#tb-dl');
  // Stays in the toolbar once anything has been downloaded this session.
  const show = ds.length > 0 || (S && S.overlay === 'dlmenu');
  if (show && tb.hidden) { tb.classList.remove('dl-new'); void tb.offsetWidth; tb.classList.add('dl-new'); }
  tb.hidden = !show;
  for (const [btn, dot] of [[tb, $('#tb-dl-dot')], [$('#btn-downloads'), $('#dl-dot')]]) {
    btn.classList.toggle('dl-active', active.length > 0);
    btn.classList.toggle('dl-unknown', active.length > 0 && !known.length);
    btn.style.setProperty('--p', String(pct));
    // Toolbar: the ring shows progress, the dot means "finished, not looked at yet".
    dot.hidden = btn === tb ? !(unseen && !active.length) : !(active.length || unseen);
    dot.className = 'dot ' + (active.length ? 'active' : 'done');
  }
  const title = active.length ? `Downloading ${active.length === 1 ? active[0].name : active.length + ' files'}${known.length ? ` · ${pct}%` : ''}` : unseen ? 'Download finished' : 'Downloads';
  tb.title = title; $('#btn-downloads').title = title;
  if (ds.length !== dlLastCount) {
    const fresh = ds.filter(d => d.state === 'progressing' && !dlSeenIds.has(d.id));
    if (dlLastCount >= 0 && fresh.length && ds.length > dlLastCount) flyDownload();
    dlLastCount = ds.length;
  }
  for (const d of ds) dlSeenIds.add(d.id);
  // Everything finished: a tick draws itself on the downloads button.
  if (dlWasActive && !active.length && ds.some(d => d.state === 'completed' && !d.seen)) tickDownload();
  dlWasActive = active.length > 0;
  // Live progress notice over the page while anything downloads (in the window it started in).
  const mine = active.filter(d => !d.wid || d.wid === S.windowId);
  if (mine.length) {
    const active = mine, known = mine.filter(d => d.total > 0);
    const pct = known.length ? Math.round(known.reduce((a, d) => a + d.received, 0) / known.reduce((a, d) => a + d.total, 0) * 100) : 0;
    const name = active.length === 1 ? active[0].name : `${active.length} files`;
    const sizes = known.length ? ` · ${pct}%` : '';
    const html = `${icon('download')}<span class="t-dl"><span class="t-name">Downloading ${esc(name)}${sizes}</span>`
      + `<i class="t-bar ${known.length ? '' : 'busy'}"><b style="width:${known.length ? pct : 30}%"></b></i></span>`;
    if (html !== dlToastHtml) { dlToastHtml = html; toast(html, 20000, [{ label: 'Show', run: () => openDlMenu() }]); }
  } else dlToastHtml = '';
}
let dlToastHtml = '';
// One row per download. Finished files can be opened (click the name), shown in their folder or
// dragged out to another app; cancelled and failed ones downloaded again.
function fmtLeft(sec) {
  if (!isFinite(sec) || sec <= 0) return '';
  if (sec < 60) return `${Math.max(1, Math.round(sec))} s left`;
  if (sec < 3600) return `${Math.round(sec / 60)} min left`;
  return `${Math.floor(sec / 3600)} h ${Math.round(sec % 3600 / 60)} min left`;
}
function fmtWhen(t) {
  if (!t) return '';
  const d = new Date(t), now = new Date();
  const time = d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  if (d.toDateString() === now.toDateString()) return time;
  const y = new Date(now); y.setDate(now.getDate() - 1);
  if (d.toDateString() === y.toDateString()) return 'Yesterday ' + time;
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}
function dlRows(ds) {
  return ds.map(d => {
    const pct = d.total ? Math.round(d.received / d.total * 100) : 0;
    const prog = d.state === 'progressing';
    const ok = d.state === 'completed' && !d.missing;
    const speed = prog && d.speed > 1024 ? `${fmtBytes(d.speed)}/s` : '';
    const left = prog && d.total && d.speed > 1024 ? fmtLeft((d.total - d.received) / d.speed) : '';
    const sub = prog ? [`${fmtBytes(d.received)}${d.total ? ' of ' + fmtBytes(d.total) : ''}`, speed, left].filter(Boolean).join(' · ')
      : d.state === 'completed' ? (d.missing ? 'Moved or deleted' : [fmtBytes(d.received), fmtWhen(d.finished)].filter(Boolean).join(' · '))
      : d.state === 'cancelled' ? 'Cancelled' : 'Failed';
    const canRetry = !prog && (d.state !== 'completed' || d.missing) && /^https?:/i.test(d.url || '');
    const was = dlStates.get(d.id); dlStates.set(d.id, d.state);
    if (was === 'progressing' && ok) dlFresh.set(d.id, Date.now());
    const fresh = Date.now() - (dlFresh.get(d.id) || 0) < 1500 && motionOK();
    return `<div class="dl ${ok ? 'done' : ''} ${prog ? 'prog' : ''} ${fresh ? 'fresh' : ''}" data-dl="${d.id}" ${ok ? 'draggable="true" title="Drag to copy it somewhere else"' : ''}>
        <span class="ic">${icon('file', 18)}</span>
        <div class="meta"><div class="name" data-open title="${ok ? 'Open' : ''}">${esc(d.name)}</div><div class="sub">${esc(sub)}</div>
          ${prog ? `<div class="bar"><i style="width:${pct}%"></i></div>` : ''}</div>
        ${prog ? `<button class="ib" data-cancel title="Cancel">${icon('x', 14)}</button>`
          : `${canRetry ? `<button class="ib" data-retry title="Download again">${icon('reload', 14)}</button>` : ''}${ok ? `<button class="ib" data-show title="Show in folder">${icon('folder', 15)}</button>` : ''}<button class="ib dl-rm" data-remove title="Remove from list">${icon('x', 13)}</button>`}
      </div>`;
  }).join('');
}
// Clicks on download rows (the toolbar's menu and the Downloads panel).
function dlClick(e, after) {
  const row = e.target.closest('[data-dl]'); if (!row) return;
  const id = Number(row.dataset.dl);
  if (e.target.closest('[data-cancel]')) send('cancel-download', id);
  else if (e.target.closest('[data-retry]')) send('retry-download', id);
  else if (e.target.closest('[data-remove]')) slideAway([row], () => send('remove-download', id));
  else if (e.target.closest('[data-show]')) { send('show-download', id); after && after(); }
  else if (row.classList.contains('done') && (e.target.closest('[data-open]') || after)) { send('open-download', id); after && after(); }
}
function dlDragStart(e) {
  const row = e.target.closest && e.target.closest('.dl.done[data-dl]'); if (!row) return;
  e.preventDefault();
  send('dl-drag', Number(row.dataset.dl));
}
function renderDlMenu() {
  const ds = (S.downloads || []).slice(0, 6);
  setHTML($('#dlmenu-list'), ds.length ? dlRows(ds) : `<div class="empty">No downloads yet</div>`);
}
function openDlMenu() {
  const r = $('#tb-dl').getBoundingClientRect(), m = $('#dlmenu');
  renderDlMenu();
  m.style.left = Math.max(8, Math.min(window.innerWidth - 338, r.right - 330)) + 'px';
  m.style.top = (r.bottom + 6) + 'px';
  $('#dlmenu-wrap').hidden = false;
  raiseOverlay('dlmenu');
  send('downloads-seen');
  setTimeout(() => m.focus({ preventScroll: true }), 0);
}
function closeDlMenu() { pendingOverlay = null; $('#dlmenu-wrap').hidden = true; if (S && S.overlay === 'dlmenu') send('overlay', null); }
$('#upd-pill').addEventListener('click', () => send('update-install'));
$('#tb-dl').addEventListener('click', () => { if (S && S.overlay === 'dlmenu') closeDlMenu(); else openDlMenu(); });
$('#dlmenu-wrap').addEventListener('mousedown', (e) => { if (e.target.id === 'dlmenu-wrap') closeDlMenu(); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && S && S.overlay === 'dlmenu') closeDlMenu(); });
$('#dlmenu-all').addEventListener('click', () => { closeDlMenu(); if (panel !== 'downloads') togglePanel('downloads'); });
$('#dlmenu-list').addEventListener('click', (e) => dlClick(e, closeDlMenu));
$('#dlmenu-list').addEventListener('dragstart', dlDragStart);

function renderDownloads() {
  const ds = S.downloads;
  setHTML($('#downloads-body'), !ds.length ? `<div class="empty">${icon('download', 22)}<br>Files you download appear here.</div>` :
    dlRows(ds) + `<button class="link" id="dl-clear" style="margin-top:6px">Clear list</button>`);
}
$('#downloads-body').addEventListener('click', (e) => {
  if (e.target.id === 'dl-clear') return slideAway([...$('#downloads-body').querySelectorAll('.dl:not(.prog)')], () => send('clear-downloads'));
  dlClick(e);
});
$('#downloads-body').addEventListener('dragstart', dlDragStart);

// ---------------------------------------------------------------------- extensions
// The extension buttons come from <browser-action-list> (electron-chrome-extensions).
// We point it at the active tab and hide the ones the user tucked away.
// Only pinned extensions sit in the toolbar; the puzzle button lists all of them.
function syncActions() {
  for (const list of [$('#actions'), $('#actions-all')]) {
    if (S && list.getAttribute('tab') !== String(S.activeWcId)) list.setAttribute('tab', String(S.activeWcId));
  }
  const withButtons = EXT.filter(e => e.hasAction && !e.builtin);
  $('#ext-bar').hidden = withButtons.length === 0 || panel === 'extensions';
  $('#ext-menu-btn').hidden = withButtons.length === 0;
  applyHiddenActions();
  if (S && S.overlay === 'extmenu') renderExtMenu();
}
function applyHiddenActions() {
  const root = $('#actions').shadowRoot;
  if (root) {
    const hidden = new Set(EXT.filter(e => e.hidden || e.builtin).map(e => e.id));
    root.querySelectorAll('.action').forEach(b => { const was = b.style.display === 'none', now = hidden.has(b.id); b.style.display = now ? 'none' : ''; if (was && !now) dropExtension(b); });
  }
  const all = $('#actions-all').shadowRoot;
  if (all) {
    const builtin = new Set(EXT.filter(e => e.builtin).map(e => e.id));
    all.querySelectorAll('.action').forEach(b => { b.style.display = builtin.has(b.id) ? 'none' : ''; });
  }
}
// Chromium can keep stale "not draggable" strips in the title bar after its buttons change
// size (extension buttons tucked away, downloads button appearing): the empty part next to
// the buttons then wouldn't drag the window. Whenever the bar's pieces resize, switch the
// bar's drag area off and on so the window recomputes it.
let regionRaf = 0;
function refreshDragRegions() {
  if (regionRaf) return;
  regionRaf = requestAnimationFrame(() => {
    const tb = $('#titlebar'); tb.style.setProperty('-webkit-app-region', 'no-drag');
    requestAnimationFrame(() => { tb.style.removeProperty('-webkit-app-region'); regionRaf = 0; });
  });
}
// If a press on an empty part of the top bar reaches us at all, Windows didn't treat it as a
// drag (stale map): move the window ourselves, refresh the map, and handle double-click too.
let lastBarPress = 0;
$('#titlebar').addEventListener('pointerdown', (e) => {
  if (e.button !== 0) return;
  const t = e.target;
  if (!(t.id === 'titlebar' || t.classList.contains('tb-main') || t.classList.contains('tb-left'))) return;
  e.preventDefault();
  refreshDragRegions();
  const now = Date.now();
  if (now - lastBarPress < 400) { lastBarPress = 0; send('win', 'max'); return; }
  lastBarPress = now;
  try { t.setPointerCapture(e.pointerId); } catch {}
  send('win-drag', 'start');
  const end = () => { send('win-drag', 'stop'); t.removeEventListener('pointerup', end); t.removeEventListener('lostpointercapture', end); };
  t.addEventListener('pointerup', end); t.addEventListener('lostpointercapture', end);
});
if (window.ResizeObserver) {
  const ro = new ResizeObserver(() => refreshDragRegions());
  for (const sel of ['.tb-left', '.tb-nav', '#addr', '.tb-right', '.winbtns', '#bmbar']) { const el = $(sel); if (el) ro.observe(el); }
}
customElements.whenDefined('browser-action-list').then(() => {
  for (const id of ['#actions', '#actions-all']) {
    const root = $(id).shadowRoot;
    if (root) new MutationObserver((recs) => {
      applyHiddenActions(); if (S && S.overlay === 'extmenu') renderExtMenu();
      if (id === '#actions') for (const r of recs) for (const n of r.addedNodes) if (n.classList && n.classList.contains('action')) dropExtension(n);
    }).observe(root, { childList: true });
  }
});

// Rows line up with the buttons of the second <browser-action-list>, which opens the popups.
function extMenuButtons() {
  const root = $('#actions-all').shadowRoot; if (!root) return [];
  return [...root.querySelectorAll('.action')].filter(b => b.style.display !== 'none');
}
function renderExtMenu() {
  const btns = extMenuButtons();
  $('#em-rows').innerHTML = btns.map(b => {
    const e = EXT.find(x => x.id === b.id) || { name: b.id, hidden: true };
    return `<div class="em-row" data-ext="${esc(b.id)}" title="${esc(e.name)}"><span>${esc(e.name)}</span>
      <button class="em-pin ${e.hidden ? '' : 'on'}" data-pin title="${e.hidden ? 'Pin to toolbar' : 'Unpin from toolbar'}">${icon('pin', 15)}</button></div>`;
  }).join('');
  $('#em-empty').hidden = btns.length > 0;
  if (pinPick && Date.now() - pinPick.at < 2000 && motionOK()) {   // the pin you just pressed pops (and tilts in when pinning)
    const b = document.querySelector(`#em-rows [data-ext="${CSS.escape(pinPick.id)}"] [data-pin]`), on = b && b.classList.contains('on');
    if (b && on !== pinPick.was) { pinPick = null; const sv = b.querySelector('svg'); if (sv) sv.animate(on ? [{ transform: 'rotate(-45deg) scale(.5)', opacity: .3 }, { transform: 'rotate(8deg) scale(1.2)', opacity: 1, offset: .6 }, { transform: 'none', opacity: 1 }] : FLIPS.down, { duration: 440, easing: on ? 'cubic-bezier(.3,1.3,.5,1)' : 'ease-out' }); }
  }
}
let pinPick = null;
function openExtMenu() {
  const r = $('#ext-menu-btn').getBoundingClientRect();
  const m = $('#extmenu');
  $('#extmenu-wrap').hidden = false;
  renderExtMenu();
  const left = Math.max(8, Math.min(window.innerWidth - 308, r.right - 300));
  m.style.left = left + 'px'; m.style.top = (r.bottom + 6) + 'px';
  m.tabIndex = -1;
  raiseOverlay('extmenu');
  setTimeout(() => m.focus({ preventScroll: true }), 0);
}
function closeExtMenu(keepFocus) { pendingOverlay = null; $('#extmenu-wrap').hidden = true; if (S && S.overlay === 'extmenu') send('overlay', null, !!keepFocus); }
$('#ext-menu-btn').addEventListener('click', () => { if (S && S.overlay === 'extmenu') closeExtMenu(); else openExtMenu(); });
$('#extmenu-wrap').addEventListener('mousedown', (e) => { if (e.target.id === 'extmenu-wrap') closeExtMenu(); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && S && S.overlay === 'extmenu') closeExtMenu(); });
$('#em-manage').addEventListener('click', () => { closeExtMenu(); if (panel !== 'extensions') togglePanel('extensions'); });
$('#em-rows').addEventListener('click', (e) => {
  const row = e.target.closest('[data-ext]'); if (!row) return;
  const id = row.dataset.ext;
  if (e.target.closest('[data-pin]')) { const x = EXT.find(z => z.id === id); pinPick = { id, was: !!e.target.closest('[data-pin]').classList.contains('on'), at: Date.now() }; send('ext-visible', id, !x || x.hidden); return; }
  const btn = extMenuButtons().find(b => b.id === id);
  if (btn) { btn.click(); setTimeout(() => closeExtMenu(true), 50); }
});
$('#em-rows').addEventListener('mouseover', (e) => {
  const row = e.target.closest('[data-ext]');
  document.querySelectorAll('.em-row.hover').forEach(x => x.classList.remove('hover'));
  if (row) row.classList.add('hover');
});
// Clicking an icon in the menu opens its popup too; close the menu after.
$('#actions-all').addEventListener('click', () => setTimeout(() => closeExtMenu(true), 50));

function renderExtensions() {
  const body = $('#extensions-body');
  const rows = EXT.map(e => `
    <div class="ext" data-ext="${esc(e.id)}" title="${esc(e.description)}">
      <img src="crx://extension-icon/${esc(e.id)}/32/2?partition=_self" alt="">
      <div class="meta"><div class="name">${esc(e.name)}</div><div class="sub">${e.builtin ? 'Built in · Shields · ' : e.unpacked ? 'Unpacked · ' : ''}${esc(e.version)}</div></div>
      ${e.hasAction && !e.builtin ? `<button class="ib ${e.hidden ? 'off' : 'on'}" data-act="vis" title="${e.hidden ? 'Pin button to toolbar' : 'Unpin button from toolbar'}">${icon('pin', 15)}</button>` : ''}
      ${e.options ? `<button class="ib" data-act="opt" title="Options">${icon('gear', 15)}</button>` : ''}
      ${e.builtin ? '' : `<button class="ib" data-act="rm" title="Remove">${icon('trash', 15)}</button>`}
    </div>`).join('');
  setHTML(body, (rows || `<div class="empty">${icon('puzzle', 22)}<br>No extensions yet.<br>Click <b>Get extensions</b> to browse the Chrome Web Store, then press <b>Add to Chrome</b>.</div>`) + `
    <button class="btn" id="ext-unpacked" style="margin-top:8px">Load unpacked extension…</button>
    <div class="note">Ad blocking is built in (<b>Shields</b>), so ad-blocker extensions aren't needed and may not work here.</div>`);
}
$('#extensions-body').addEventListener('click', (e) => {
  if (e.target.closest('#ext-unpacked')) return send('ext-unpacked');
  const row = e.target.closest('[data-ext]'); const act = e.target.closest('[data-act]');
  if (!row || !act) return;
  const id = row.dataset.ext;
  if (act.dataset.act === 'rm') send('ext-remove', id);
  if (act.dataset.act === 'opt') send('ext-options', id);
  if (act.dataset.act === 'vis') { const x = EXT.find(z => z.id === id); send('ext-visible', id, x.hidden); }
});

// ---------------------------------------------------------------------- volume mixer
// Slider runs 0–300%. The first two thirds of the track cover 0–100% so normal
// adjustments get most of the travel; the last third is boost up to 300%.
const toSlider = (v) => v <= 1 ? v * 200 : 200 + (v - 1) * 50;     // 0..300
const fromSlider = (x) => x <= 200 ? x / 200 : 1 + (x - 200) / 50;  // -> 0..3
let volKey = '';
let draggingVol = null;
// Levels this window just set: shown (and used by the scroll wheel) until Drift's own state,
// which updates a moment later, has caught up.
const volLocal = new Map();   // tab id -> { v, at }
function volOf(t) { const l = volLocal.get(t.id); if (l && performance.now() - l.at < 1500) return l.v; volLocal.delete(t.id); return t.volume; }

function renderVolume() {
  const list = S.tabs.filter(t => t.hadAudio || t.audible || t.volume !== 1);
  const key = list.map(t => `${t.id}:${t.muted}:${t.audible}:${t.title}:${t.id === S.activeId}`).join('|');
  const body = $('#volume-body');
  if (key !== volKey) {
    volKey = key;
    body.innerHTML = !list.length ? `<div class="empty">${icon('sound', 22)}<br>Tabs that play sound show up here.<br>Drag a slider to make one quieter or louder.</div>` :
      list.map(t => `
      <div class="vol ${t.muted ? 'muted' : ''} ${t.id === S.activeId ? 'active-tab' : ''}" data-vol="${t.id}">
        <div class="top">
          ${favHTML(t)}
          <span class="name" data-act="go" title="Go to tab">${esc(tabTitle(t))}</span>
          <span class="pct" data-act="reset" title="Click to reset to 100%"></span>
          <button class="ib ${t.audible && !t.muted ? 'on' : ''}" data-act="mute" title="${t.muted ? 'Unmute' : 'Mute'}">${icon(t.muted ? 'muted' : 'sound', 15)}</button>
        </div>
        <div class="slider"><input type="range" min="0" max="300" step="2"></div>
        <div class="marks"><span style="left:0;transform:none">0</span><span style="left:66.67%">100%</span><span style="right:0;transform:none">300%</span></div>
      </div>`).join('') + `<div class="note">Scroll on a tab's speaker icon to adjust it quickly. Over 100% boosts quiet streams.</div>`;
  }
  for (const t of list) {
    const row = body.querySelector(`[data-vol="${t.id}"]`); if (!row) continue;
    const r = row.querySelector('input');
    if (draggingVol !== t.id) r.value = toSlider(volOf(t));
    paintVol(row, draggingVol === t.id ? fromSlider(Number(r.value)) : volOf(t));
  }
}
function paintVol(row, v) {
  const r = row.querySelector('input');
  r.style.setProperty('--fill', (toSlider(v) / 3) + '%');
  const pct = row.querySelector('.pct');
  pct.textContent = Math.round(v * 100) + '%';
  pct.classList.toggle('boost', v > 1.001);
}
$('#volume-body').addEventListener('input', (e) => {
  if (e.target.type !== 'range') return;
  const row = e.target.closest('[data-vol]'); const id = Number(row.dataset.vol);
  let v = fromSlider(Number(e.target.value));
  if (Math.abs(v - 1) < 0.03) { v = 1; }            // gentle snap to 100%
  draggingVol = id; paintVol(row, v);
  sendVolume(id, v);
});
// At most ~30 updates a second while dragging (a 240 Hz screen would otherwise send 240), and
// always the final value.
let volLast = 0, volTimer = 0, volPending = null;
function sendVolume(id, v, now = false) {
  volLocal.set(id, { v, at: performance.now() });
  volPending = [id, v];
  const go = () => { volTimer = 0; volLast = performance.now(); if (volPending) { send('tab-volume', ...volPending); volPending = null; } };
  if (now) { clearTimeout(volTimer); return go(); }
  if (volTimer) return;
  const wait = Math.max(0, 33 - (performance.now() - volLast));
  if (!wait) go(); else volTimer = setTimeout(go, wait);
}
$('#volume-body').addEventListener('change', (e) => {
  if (e.target.type === 'range') { const row = e.target.closest('[data-vol]'); let v = fromSlider(Number(e.target.value)); if (Math.abs(v - 1) < 0.03) v = 1; sendVolume(Number(row.dataset.vol), v, true); }
  draggingVol = null;
});
$('#volume-body').addEventListener('pointerup', () => { draggingVol = null; });
$('#volume-body').addEventListener('click', (e) => {
  const row = e.target.closest('[data-vol]'); const act = e.target.closest('[data-act]');
  if (!row || !act) return;
  const id = Number(row.dataset.vol);
  if (act.dataset.act === 'mute') send('toggle-mute', id);
  if (act.dataset.act === 'reset') sendVolume(id, 1, true);
  if (act.dataset.act === 'go') send('activate', id);
});

// Scroll over a tab's speaker icon: ±10% per notch.
function wheelVolume(e) {
  const btn = e.target.closest('.audio'); if (!btn) return;
  const el = e.target.closest('[data-id]'); if (!el) return;
  e.preventDefault();
  const t = S.tabs.find(x => x.id === Number(el.dataset.id)); if (!t) return;
  const step = e.deltaY < 0 ? 0.1 : -0.1;
  const v = Math.max(0, Math.min(3, Math.round((volOf(t) + step) * 10) / 10));
  sendVolume(t.id, v, true);
  toast(`${icon('sound')}<span>${esc(tabTitle(t))} — ${Math.round(v * 100)}%</span>`);
}
$('#tablist').addEventListener('wheel', wheelVolume, { passive: false });
$('#essentials').addEventListener('wheel', wheelVolume, { passive: false });

// ---------------------------------------------------------------------- bookmarks bar
function findBm(id, list = BM) {
  for (const it of list) {
    if (it.id === id) return it;
    if (it.type === 'folder') { const f = findBm(id, it.children); if (f) return f; }
  }
  return null;
}
function bmIcon(it) {
  if (it.type === 'folder') return icon('folder', 14);
  return favHTML({ url: it.url, favicon: it.icon }, 14);
}
let bmPending = false;
function renderBookmarks() {
  if (bmDrag != null || dragId != null) { bmPending = true; return; }
  bmPending = false;
  const box = $('#bm-items');
  const known = bmKnown; bmKnown = new Set(BM.map(b => b.id));
  // Just bookmarked the page you're on (star or Ctrl+D): one new item, for this page's address.
  let fresh = known ? BM.filter(b => !known.has(b.id)) : [];
  if (fresh.length !== 1 || !S || fresh[0].url !== S.nav.url) fresh = [];
  queueMicrotask(() => fresh.forEach(b => flyBookmark(b.id)));
  box.innerHTML = BM.length ? BM.map(it => `
    <button class="bm ${it.type === 'folder' ? 'folder' : ''}" data-bm="${esc(it.id)}" draggable="true" title="${esc(it.type === 'folder' ? it.title : (it.title ? it.title + '\n' : '') + it.url)}">
      ${bmIcon(it)}${it.title ? `<span>${esc(it.title)}</span>` : ''}${it.type === 'folder' ? `<span style="display:flex;opacity:.6">${icon('chev', 12)}</span>` : ''}
    </button>`).join('')
    : `<span class="bm-hint">Bookmark pages with the ☆ in the address bar or Ctrl+D<button id="bm-import-hint">Import bookmarks</button></span>`;
  const hint = $('#bm-import-hint');
  if (hint) hint.onclick = async () => { await openSettingsAt(); };
  layoutBookmarks();
}
async function openSettingsAt() {
  if (panel !== 'settings') togglePanel('settings');
  if (bmSources === null) { bmSources = await window.drift.invoke('bm-sources') || []; renderSettings(); }
}
// Hide items that don't fit and list them behind the » button.
function layoutBookmarks() {
  const box = $('#bm-items'), more = $('#bm-more');
  const items = [...box.querySelectorAll('.bm')];
  items.forEach(b => b.style.display = '');
  more.hidden = true;
  if (!items.length) return;
  const limit = box.getBoundingClientRect().right;
  let overflow = items.filter(b => b.getBoundingClientRect().right > limit + 0.5);
  if (overflow.length) {
    more.hidden = false;
    const limit2 = box.getBoundingClientRect().right;
    overflow = items.filter(b => b.getBoundingClientRect().right > limit2 + 0.5);
    overflow.forEach(b => b.style.display = 'none');
  }
  more.innerHTML = icon('more', 14);
  more.dataset.ids = JSON.stringify(overflow.map(b => b.dataset.bm));
}
window.addEventListener('resize', () => layoutBookmarks());
$('#bm-more').onclick = (e) => {
  const r = e.currentTarget.getBoundingClientRect();
  const items = JSON.parse(e.currentTarget.dataset.ids || '[]').map(id => findBm(id)).filter(Boolean);
  openBmPopup(items, r.right - 260, r.bottom + 4, null);
};
$('#bm-items').addEventListener('mouseover', (e) => {
  const b = e.target.closest('[data-bm]'); if (!b) return;
  const it = findBm(b.dataset.bm); if (it && it.type !== 'folder') warm({ url: it.url });
});
$('#bm-items').addEventListener('click', (e) => {
  const b = e.target.closest('[data-bm]'); if (!b) return;
  const it = findBm(b.dataset.bm); if (!it) return;
  if (it.type === 'folder') { const r = b.getBoundingClientRect(); openBmPopup(it.children, r.left, r.bottom + 4, it); }
  else send('bm-open', it.id, e.ctrlKey || e.metaKey || e.shiftKey);
});
// Middle-click (scroll-wheel click) opens a bookmark in a background tab, or a folder's
// bookmarks all at once. Pressing the wheel would otherwise start autoscroll on Windows,
// which swallows the click.
$('#bm-items').addEventListener('mousedown', (e) => { if (e.button === 1 && e.target.closest('[data-bm]')) e.preventDefault(); });
$('#bm-items').addEventListener('auxclick', (e) => {
  const b = e.target.closest('[data-bm]'); if (!b || e.button !== 1) return;
  e.preventDefault(); send('bm-open-background', b.dataset.bm);
});
$('#bmbar').addEventListener('contextmenu', (e) => {
  e.preventDefault();
  const b = e.target.closest('[data-bm]');
  if (b) send('bm-menu', b.dataset.bm); else send('bm-bar-menu');
});
// Drag to reorder bookmarks, or drop a tab from the sidebar to bookmark it.
let bmDrag = null;
$('#bm-items').addEventListener('dragstart', (e) => {
  const b = e.target.closest('[data-bm]'); if (!b) return;
  bmDrag = b.dataset.bm; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', bmDrag);
  requestAnimationFrame(() => b.classList.add('dragging'));
});
$('#bm-items').addEventListener('dragend', () => { bmDrag = null; document.querySelectorAll('.bm.dragging').forEach(x => x.classList.remove('dragging')); clearBmDrop(); if (bmPending) renderBookmarks(); });
function clearBmDrop() { document.querySelectorAll('.bm-drop').forEach(x => x.remove()); document.querySelectorAll('.bm.drop-into').forEach(x => x.classList.remove('drop-into')); $('#bmbar').classList.remove('drop-target'); }
function bmDropIndex(x) {
  const items = [...$('#bm-items').querySelectorAll('.bm')].filter(b => b.style.display !== 'none' && b.dataset.bm !== bmDrag);
  const i = items.findIndex(b => { const r = b.getBoundingClientRect(); return x < r.left + r.width / 2; });
  return { items, before: i < 0 ? null : items[i] };
}
// Over the middle of a folder, a drop goes into the folder; elsewhere it reorders the bar.
function bmFolderUnder(e) {
  const f = e.target.closest && e.target.closest('.bm.folder');
  if (!f || f.dataset.bm === bmDrag) return null;
  const r = f.getBoundingClientRect();
  return e.clientX > r.left + r.width * 0.2 && e.clientX < r.right - r.width * 0.2 ? f : null;
}
$('#bmbar').addEventListener('dragover', (e) => {
  if (bmDrag == null && dragId == null) return;
  e.preventDefault();
  clearBmDrop();
  if (dragId != null) $('#bmbar').classList.add('drop-target');
  const folder = bmFolderUnder(e);
  if (folder) { folder.classList.add('drop-into'); return; }
  const { before } = bmDropIndex(e.clientX);
  const line = document.createElement('i'); line.className = 'bm-drop';
  before ? before.before(line) : $('#bm-items').append(line);
});
$('#bmbar').addEventListener('dragleave', (e) => { if (!e.relatedTarget || !$('#bmbar').contains(e.relatedTarget)) clearBmDrop(); });
$('#bmbar').addEventListener('drop', (e) => {
  e.preventDefault();
  const folder = bmFolderUnder(e);
  if (folder) {
    if (bmDrag != null) send('bm-move-into', bmDrag, folder.dataset.bm);
    else if (dragId != null) send('bm-add-tab-into', dragId, folder.dataset.bm);
    clearBmDrop(); return;
  }
  const { before } = bmDropIndex(e.clientX);
  const idx = before ? BM.findIndex(b => b.id === before.dataset.bm) : BM.length;
  if (bmDrag != null) send('bm-move', bmDrag, idx < 0 ? BM.length : idx);
  else if (dragId != null) send('bm-add-tab', dragId, idx < 0 ? BM.length : idx);
  clearBmDrop();
});

// ---------------------------------------------------------------------- dialogs
let modalSubmit = null;
function openModal(html, onSubmit, focusSel) {
  const m = $('#modal');
  m.innerHTML = html;
  modalSubmit = onSubmit;
  $('#modal-wrap').hidden = false;
  raiseOverlay('modal');
  setTimeout(() => { const f = m.querySelector(focusSel || 'input'); if (f) { f.focus(); if (f.select) f.select(); } }, 30);
}
function closeModal() { pendingOverlay = null; modalSubmit = null; send('overlay', null); }
$('#modal').addEventListener('submit', (e) => {
  e.preventDefault();
  const data = Object.fromEntries(new FormData($('#modal')).entries());
  if (modalSubmit && modalSubmit(data) !== false) closeModal();
});
$('#modal').addEventListener('click', (e) => {
  const b = e.target.closest('[data-m]'); if (!b) return;
  if (b.dataset.m === 'cancel') closeModal();
  if (b.dataset.m === 'delete' && b.dataset.bm) { send('bm-delete', b.dataset.bm); closeModal(); }
  if (b.dataset.m === 'delete' && b.dataset.af) { const id = b.dataset.af; closeModal(); window.drift.invoke('af-delete', id).then(ok => { if (ok) slideAway([document.querySelector(`#forms-body [data-af="${CSS.escape(id)}"]`)], () => send('af-list')); }); }
  if (b.dataset.m === 'delete' && b.dataset.pw) { const id = b.dataset.pw; closeModal(); slideAway([document.querySelector(`#passwords-body [data-pw="${CSS.escape(id)}"]`)], () => send('pw-delete', id)); }
});
$('#modal-wrap').addEventListener('mousedown', (e) => { if (e.target.id === 'modal-wrap') closeModal(); });
$('#modal').addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); closeModal(); } });

function editBookmark(b) {
  const isFolder = b.type === 'folder';
  openModal(`
    <h3>${b.id ? (isFolder ? 'Edit folder' : 'Edit bookmark') : (isFolder ? 'New folder' : 'New bookmark')}</h3>
    <label>Name<input name="title" value="${esc(b.title || '')}" spellcheck="false"></label>
    ${isFolder ? '' : `<label>Address<input name="url" value="${esc(b.url || '')}" spellcheck="false"></label>`}
    <div class="actions">${b.id ? `<button type="button" class="danger" data-m="delete" data-bm="${esc(b.id)}">Delete</button>` : ''}
      <span class="grow"></span><button type="button" data-m="cancel">Cancel</button><button type="submit" class="primary">Save</button></div>`,
  (d) => { send('bm-save', b.id || null, { type: b.type, title: d.title, url: d.url }); });
}

// ---------------------------------------------------------------------- passwords panel
let openPw = null;
let revealed = {};   // id -> password text currently shown
function renderPasswords(fromData) {
  const q = $('#pw-filter').value.trim().toLowerCase();
  const list = PW.filter(p => !q || p.host.includes(q) || (p.username || '').toLowerCase().includes(q));
  const body = $('#passwords-body');
  if (!fromData && body.dataset.key === JSON.stringify([q, openPw, Object.keys(revealed), PW.length])) return;
  body.dataset.key = JSON.stringify([q, openPw, Object.keys(revealed), PW.length]);
  body.innerHTML = !PW.length ? `<div class="empty">${icon('key', 22)}<br>No saved passwords yet.<br>Drift offers to save them when you sign in,<br>or <button class="link" id="pw-import-empty">import a CSV file</button>.</div>`
    : !list.length ? `<div class="empty">No matches</div>`
    : list.map(p => `
    <div class="pw ${openPw === p.id ? 'open' : ''}" data-pw="${esc(p.id)}">
      <div class="pw-row" data-act="toggle">
        <span class="letter" style="background:${letterColor(p.host)}">${esc(p.host[0] || '?')}</span>
        <div class="meta"><div class="name">${esc(p.host)}</div><div class="sub">${esc(p.username || '(no username)')}</div></div>
        <span class="chev">${icon('chev', 14)}</span>
      </div>
      <div class="pw-detail">
        <div class="pw-field"><span class="k">Username</span><span class="v">${esc(p.username || '—')}</span>
          <button class="ib" data-act="copy-user" title="Copy username">${icon('copy', 14)}</button></div>
        <div class="pw-field"><span class="k">Password</span><span class="v secret">${revealed[p.id] !== undefined ? esc(revealed[p.id]) : '••••••••••'}</span>
          <button class="ib" data-act="reveal" title="${revealed[p.id] !== undefined ? 'Hide' : 'Show'} password">${icon(revealed[p.id] !== undefined ? 'eyeoff' : 'eye', 14)}</button>
          <button class="ib" data-act="copy-pass" title="Copy password (cleared from clipboard after 30s)">${icon('copy', 14)}</button></div>
        <div class="pw-actions"><button data-act="open">Open site</button><button data-act="edit">Edit</button><button class="danger" data-act="delete">Delete</button></div>
      </div>
    </div>`).join('');
  const imp = $('#pw-import-empty'); if (imp) imp.onclick = () => send('pw-import');
}
$('#pw-filter').addEventListener('input', () => renderPasswords(true));
$('#pw-add').onclick = () => editPassword(null);
$('#passwords-body').addEventListener('click', async (e) => {
  const row = e.target.closest('[data-pw]'); const act = e.target.closest('[data-act]');
  if (!row || !act) return;
  const id = row.dataset.pw; const p = PW.find(x => x.id === id); if (!p) return;
  const a = act.dataset.act;
  if (a === 'toggle') { openPw = openPw === id ? null : id; renderPasswords(true); if (openPw) openDetail(id); }
  if (a === 'copy-user') { send('pw-copy', id, 'username'); toast(`${icon('copy')}<span>Username copied</span>`); copyTick(act); }
  if (a === 'copy-pass') { send('pw-copy', id, 'password'); toast(`${icon('copy')}<span>Password copied — clears in 30s</span>`); copyTick(act); }
  if (a === 'reveal') {
    if (revealed[id] !== undefined) delete revealed[id];
    else {
      revealed[id] = await window.drift.invoke('pw-reveal', id) || '';
      setTimeout(() => { delete revealed[id]; if (panel === 'passwords') renderPasswords(true); }, 20000);
    }
    renderPasswords(true);
    revealAnim(id, revealed[id]);
  }
  if (a === 'open') send('navigate', p.url, true);
  if (a === 'edit') editPassword(p);
  if (a === 'delete') slideAway([row], () => send('pw-delete', id));
});
function editPassword(p) {
  openModal(`
    <h3>${p ? 'Edit password' : 'Add password'}</h3>
    <label>Website<input name="url" value="${esc(p ? p.url : '')}" placeholder="https://example.com" spellcheck="false" ${p ? 'readonly' : ''}></label>
    <label>Username<input name="username" value="${esc(p ? p.username : '')}" spellcheck="false"></label>
    <label>Password<input name="password" type="password" placeholder="${p ? 'Leave blank to keep the current password' : ''}"></label>
    <div class="actions">${p ? `<button type="button" class="danger" data-m="delete" data-pw="${esc(p.id)}">Delete</button>` : ''}<span class="grow"></span>
      <button type="button" data-m="cancel">Cancel</button><button type="submit" class="primary">Save</button></div>`,
  (d) => {
    if (!p && (!d.url || !d.password)) return false;
    send('pw-save', p ? p.id : null, { url: d.url, username: d.username, password: d.password });
  }, p ? 'input[name=username]' : 'input[name=url]');
}

// ---------------------------------------------------------------------- saved forms panel
const AF_FIELDS = [['name', 'Name'], ['email', 'Email'], ['phone', 'Phone'], ['org', 'Company'], ['street', 'Address'], ['line2', 'Apt, suite'],
  ['city', 'City'], ['state', 'State'], ['zip', 'ZIP code'], ['country', 'Country']];
let openAf = null;
const afLabel = (f) => f.name || f.email || f.org || f.street || 'Saved info';
const afSub = (f) => [[f.street, f.city, f.state].filter(Boolean).join(', '), f.email, f.phone].filter(s => s && s !== afLabel(f))[0] || '';
function renderForms(fromData) {
  const body = $('#forms-body');
  const key = JSON.stringify([openAf, AF.map(f => f.id + f.updated)]);
  if (!fromData && body.dataset.key === key) return;
  body.dataset.key = key;
  body.innerHTML = !AF.length ? `<div class="empty">${icon('form', 22)}<br>No saved info yet.<br>Save your name, email and address,<br>and Drift fills in forms for you.<br><button class="link" id="af-add-empty">Add your info</button></div>`
    : AF.map(f => `
    <div class="pw ${openAf === f.id ? 'open' : ''}" data-af="${esc(f.id)}">
      <div class="pw-row" data-act="toggle">
        <span class="letter" style="background:${letterColor(afLabel(f))}">${esc(afLabel(f)[0] || '?')}</span>
        <div class="meta"><div class="name">${esc(afLabel(f))}</div><div class="sub">${esc(afSub(f))}</div></div>
        <span class="chev">${icon('chev', 14)}</span>
      </div>
      <div class="pw-detail">
        ${AF_FIELDS.filter(([k]) => f[k]).map(([k, l]) => `<div class="pw-field"><span class="k">${l}</span><span class="v">${esc(f[k])}</span>
          <button class="ib" data-act="copy" data-k="${k}" title="Copy ${l.toLowerCase()}">${icon('copy', 14)}</button></div>`).join('')}
        <div class="pw-actions"><button data-act="edit">Edit</button><button class="danger" data-act="delete">Delete</button></div>
      </div>
    </div>`).join('');
  const add = $('#af-add-empty'); if (add) add.onclick = () => editForm(null);
}
$('#af-add').onclick = () => editForm(null);
$('#forms-body').addEventListener('click', async (e) => {
  const row = e.target.closest('[data-af]'); const act = e.target.closest('[data-act]');
  if (!row || !act) return;
  const id = row.dataset.af; const f = AF.find(x => x.id === id); if (!f) return;
  const a = act.dataset.act;
  if (a === 'toggle') {
    openAf = openAf === id ? null : id; renderForms(true);
    const d = openAf && motionOK() && document.querySelector(`#forms-body [data-af="${CSS.escape(id)}"] .pw-detail`);
    if (d) d.animate([{ opacity: 0, transform: 'translateY(-6px)' }, { opacity: 1, transform: 'none' }], { duration: 200, easing: 'cubic-bezier(.2,.8,.3,1)' });
  }
  if (a === 'copy') { send('af-copy', id, act.dataset.k); toast(`${icon('copy')}<span>Copied</span>`); copyTick(act); }
  if (a === 'edit') editForm(f);
  if (a === 'delete') { if (await window.drift.invoke('af-delete', id)) slideAway([row], () => send('af-list')); }
});
function editForm(f) {
  const v = (k) => esc(f ? f[k] || '' : '');
  const inp = (k, l, extra = '') => `<label class="${['name', 'email', 'street', 'line2'].includes(k) ? 'wide' : ''}">${l}<input name="${k}" value="${v(k)}" spellcheck="false" ${extra}></label>`;
  openModal(`
    <h3>${f ? 'Edit saved info' : 'Add your info'}</h3>
    <div class="af-grid">
      ${inp('name', 'Full name', 'autocomplete="off"')}
      ${inp('email', 'Email', 'type="email" autocomplete="off"')}
      ${inp('phone', 'Phone', 'type="tel" autocomplete="off"')}
      ${inp('org', 'Company (optional)', 'autocomplete="off"')}
      ${inp('street', 'Street address', 'autocomplete="off"')}
      ${inp('line2', 'Apt, suite, unit (optional)', 'autocomplete="off"')}
      ${inp('city', 'City', 'autocomplete="off"')}
      ${inp('state', 'State', 'autocomplete="off" placeholder="NJ"')}
      ${inp('zip', 'ZIP code', 'autocomplete="off" inputmode="numeric"')}
      ${inp('country', 'Country', 'autocomplete="off" placeholder="United States"')}
    </div>
    <p class="af-note">Kept on this PC${S.passwordsEncrypted ? ', encrypted with your Windows account' : ''}. Drift fills it in only when you pick it on a form.</p>
    <div class="actions">${f ? `<button type="button" class="danger" data-m="delete" data-af="${esc(f.id)}">Delete</button>` : ''}<span class="grow"></span>
      <button type="button" data-m="cancel">Cancel</button><button type="submit" class="primary">Save</button></div>`,
  (d) => {
    const fields = {}; for (const [k] of AF_FIELDS) fields[k] = (d[k] || '').trim();
    if (!Object.values(fields).some(Boolean)) return false;
    // A changed name is split into first and last name again when saved.
    send('af-save', f ? f.id : null, { ...fields, given: '', family: '' });
  });
}

// ---------------------------------------------------------------------- split view
function renderPanes(l) {
  const box = $('#panes'), div = $('#split-divider');
  const split = !!(l.split && l.panes && l.panes.length === 2 && !l.fullscreen);
  const grid = !!(l.grid && l.panes && l.panes.length > 1 && !l.fullscreen);
  document.body.classList.toggle('split', split || grid);
  if (grid) {
    // Multiviewer tiles: the selected one is outlined (with "sound from the selected one", it's the one you hear).
    div.hidden = true;
    box.innerHTML = l.panes.map(p => `<div class="pane ${p.id === l.activeId ? 'active' : ''}" style="left:${p.rect.x}px;top:${p.rect.y}px;width:${p.rect.width}px;height:${p.rect.height}px"></div>`).join('');
    return;
  }
  if (!split) { box.innerHTML = ''; div.hidden = true; return; }
  box.innerHTML = l.panes.map(p => `<div class="pane ${p.id === l.activeId ? 'active' : ''}" style="left:${p.rect.x}px;top:${p.rect.y}px;width:${p.rect.width}px;height:${p.rect.height}px"></div>`).join('');
  const [a, b] = l.panes.map(p => p.rect);
  div.hidden = false;
  div.classList.toggle('col', l.split.dir === 'col');
  if (l.split.dir === 'col') Object.assign(div.style, { left: a.x + 'px', top: (a.y + a.height) + 'px', width: a.width + 'px', height: (b.y - a.y - a.height) + 'px' });
  else Object.assign(div.style, { left: (a.x + a.width) + 'px', top: a.y + 'px', width: (b.x - a.x - a.width) + 'px', height: a.height + 'px' });
}
$('#a-split').onclick = (e) => { const r = e.currentTarget.getBoundingClientRect(); send('split-menu', r.left, r.bottom + 4); };
$('#split-divider').addEventListener('mousedown', (e) => {
  e.preventDefault();
  const l = lastLayout; if (!l || !l.split) return;
  const area = l.content, col = l.split.dir === 'col';
  const div = $('#split-divider'); div.classList.add('dragging');
  document.body.classList.add('split-dragging'); document.body.classList.toggle('col-drag', col);
  let raf = 0;
  const move = (ev) => {
    const r = col ? (ev.clientY - area.y) / area.height : (ev.clientX - area.x) / area.width;
    cancelAnimationFrame(raf); raf = requestAnimationFrame(() => send('split-ratio', r));
  };
  const up = () => {
    div.classList.remove('dragging'); document.body.classList.remove('split-dragging', 'col-drag');
    window.removeEventListener('mousemove', move); window.removeEventListener('mouseup', up);
  };
  window.addEventListener('mousemove', move); window.addEventListener('mouseup', up);
});
$('#split-divider').addEventListener('dblclick', () => send('split-ratio', 0.5));

// ---------------------------------------------------------------------- toast
let toastTimer;
// toast(html, ms, actions): actions are [{ label, run }] buttons. Notices float above the bottom
// of the page (the sidebar is narrow, and in icon mode anything wider sits under the page);
// Drift sends button clicks back here. The sidebar corner is only a fallback before startup.
let toastActions = [], toastSeq = 0;
function toast(html, ms = 3200, actions = []) {
  toastActions = actions; const token = ++toastSeq;
  const full = html + actions.map((a, i) => `<button class="t-act" data-tact="${i}">${esc(a.label)}</button>`).join('');
  const t = $('#toast');
  if (S) {   // normally: float above the page (the sidebar is too narrow, and hidden in icon mode)
    t.hidden = true; clearTimeout(toastTimer);
    send('toast-float', { html: full, ms: ms + (actions.length ? 2000 : 0), token });
    return;
  }
  t.innerHTML = full; t.hidden = false;
  t.querySelectorAll('[data-tact]').forEach(b => b.onclick = () => { const a = toastActions[Number(b.dataset.tact)]; t.hidden = true; if (a) a.run(); });
  clearTimeout(toastTimer); toastTimer = setTimeout(() => (t.hidden = true), ms + (actions.length ? 2000 : 0));
}
// "Paste and go" from the address bar's right-click menu.
window.drift.on('paste-go', (text) => {
  if (!S || S.overlay !== 'palette' || typeof text !== 'string' || !text.trim()) return;
  const q = text.trim();
  if (paletteMode === 'ess') { send('ess-add', q); paletteMode = null; return; }
  send('navigate', looksLikeUrl(q) ? q : '?' + q, paletteNewTab);
});
window.drift.on('toast-action', ({ token, index }) => { if (token === toastSeq && toastActions[index]) toastActions[index].run(); });

// ---------------------------------------------------------------------- messages from main
// An overlay opened here is shown before Drift confirms it; a state update sent just before
// the confirmation still says "no overlay" and must not close it.
// Main sends a tab's icon only when it changes, and the fixed lists once: keep what came before.
const iconMem = new Map();
window.drift.on('state', (s) => {
  for (const t of s.tabs) { if (t.favicon !== undefined) iconMem.set(t.id, t.favicon); else t.favicon = iconMem.get(t.id) || ''; }
  if (iconMem.size > s.tabs.length + 100) { const live = new Set(s.tabs.map(t => t.id)); for (const k of iconMem.keys()) if (!live.has(k)) iconMem.delete(k); }
  if (S) for (const k of ['wallpapers', 'engines', 'platform', 'canBoost', 'chrome', 'appVersion']) if (s[k] === undefined) s[k] = S[k];
  document.body.classList.toggle('private', !!s.private); $('#tb-private').hidden = !s.private;
  if (pendingOverlay) {
    if (s.overlay === pendingOverlay.mode || Date.now() - pendingOverlay.at > 1000) pendingOverlay = null;
    else s.overlay = pendingOverlay.mode;
  }
  const first = !S;
  if (themeChanging(s)) withThemeWipe(() => { S = s; render(); }); else { S = s; render(); }
  if (first) { playIntro(); if (s.private) privateIntro(); }
  siteGlow();
  checkStaleOverlay();
  if (S.overlay === 'railpeek' && railWant && document.body.classList.contains('rail-open') && !document.body.classList.contains('rail-in')) startRailSweep();
});
window.drift.on('extensions', (list) => { EXT = list; render(); });
window.drift.on('bookmarks', (list) => { BM = list; renderBookmarks(); });
window.drift.on('passwords', (list) => { PW = list; if (panel === 'passwords') renderPasswords(true); });
window.drift.on('forms', (list) => { AF = list; if (panel === 'forms') renderForms(true); });
window.drift.on('toast', (t) => {
  const actions = [];
  if (t.action && t.action.bm) actions.push({ label: t.action.label, run: () => { const b = findBm(t.action.bm); if (b) editBookmark(b); } });
  if (t.action && t.action.update) actions.push({ label: t.action.label, run: () => send('update-install') });
  if (t.action && t.action.sbUndo) actions.push({ label: 'Undo', run: () => send('sb-undo', t.action.sbUndo.wc, t.action.sbUndo.at) });
  if (t.action && t.action.zapUndo) actions.push({ label: 'Undo', run: () => send('zap-undo', t.action.zapUndo.host, t.action.zapUndo.sels) });
  if (t.action && t.action.reloadTab) actions.push({ label: 'Reload', run: () => send('reload-tab', t.action.reloadTab) });
  if (t.action && t.action.hangTab) actions.push({ label: 'Reload page', run: () => send('hang-reload', t.action.hangTab) });
  if (t.action && t.action.shot) actions.push({ label: 'Show file', run: () => send('shot-show', t.action.shot) });
  if (t.action && Array.isArray(t.action.tidyUndo)) actions.push({ label: 'Bring back', run: () => send('tidy-restore', t.action.tidyUndo, false) });
  if (t.action && t.action.dlAllow) actions.push({ label: 'Download anyway', run: () => send('dl-allow', t.action.dlAllow) });
  if (t.action && t.action.popup) {
    if (!t.action.noOpen) actions.push({ label: 'Open', run: () => send('popup-open', t.action.popup) });
    actions.push({ label: 'Always allow', run: () => send('popup-allow', t.action.popup, t.action.host) });
  }
  toast(`${icon(t.icon || 'info')}<span>${esc(t.text)}</span>`, t.ms || 3200, actions);
});
window.drift.on('bm-edit', (b) => editBookmark(b));
// QR code for the page (scan it with a phone to open the page there). The picture comes from Drift.
window.drift.on('qr', (q) => {
  openModal(`<h3>Open on your phone</h3>
    <div class="qr-box">${q.svg}</div>
    <div class="qr-url" title="${esc(q.url)}">${esc(q.url)}</div>
    <div class="actions"><span class="grow"></span><button type="button" data-m="cancel" class="primary">Done</button></div>`, null, 'button');
  // The code opens out from its centre.
  const qr = motionOK() && $('#modal .qr-box svg');
  if (qr) qr.animate([{ clipPath: 'circle(0% at 50% 50%)', transform: 'scale(.92)' }, { clipPath: 'circle(75% at 50% 50%)', transform: 'none' }], { duration: 520, delay: 120, easing: 'cubic-bezier(.3,.8,.3,1)', fill: 'backwards' });
});
window.drift.on('layout', (l) => {
  content = l.content;
  const pf = $('#page-frame');
  Object.assign(pf.style, { left: content.x + 'px', top: content.y + 'px', width: content.width + 'px', height: content.height + 'px' });
  Object.assign($('#load-line').style, { left: content.x + 8 + 'px', top: content.y - 3 + 'px', width: Math.max(0, content.width - 16) + 'px' });
  pf.hidden = l.fullscreen;
  document.body.classList.toggle('fullscreen', !!l.fullscreen);
  lastLayout = l;
  renderPanes(l);
  const ph = $('#split-ph');
  if (l.preview && !l.fullscreen) {
    const r = l.preview.rect;
    Object.assign(ph.style, { left: r.x + 'px', top: r.y + 'px', width: r.width + 'px', height: r.height + 'px' });
    setHTML(ph, `<div>${icon('split', 22)}<span>Split on the ${l.preview.side}</span></div>`);
    if (ph.hidden && motionOK()) {
      const o = { left: 'left center', right: 'right center', top: 'center top', bottom: 'center bottom' }[l.preview.side] || 'center';
      ph.style.transformOrigin = o;
      const sc = /left|right/.test(l.preview.side) ? 'scaleX(.3)' : 'scaleY(.3)';
      ph.animate([{ transform: sc, opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 260, easing: 'cubic-bezier(.2,.9,.3,1.1)' });
    }
    ph.hidden = false;
  } else ph.hidden = true;
  document.documentElement.style.setProperty('--th', (l.titleH || 40) + 'px');
  document.documentElement.style.setProperty('--bmh', (l.bmH || 0) + 'px');
  document.documentElement.style.setProperty('--cx', content.x + 'px');
  layoutBookmarks();
  placeFind();
  applyHole();
  placeSide();
});
// ---------------------------------------------------------------------- side panel
// Main places the panel's page below this header; with no site chosen yet, the empty state
// shows where the page would be.
function placeSide() {
  const sd = lastLayout && lastLayout.side, st = S && S.side;
  const head = $('#side-head'), empty = $('#side-empty'), grip = $('#side-grip');
  head.hidden = !sd; grip.hidden = !sd;
  empty.hidden = !sd || !st || (!!st.url && !st.editing);
  if (!sd) return;
  Object.assign(head.style, { left: sd.x + 'px', top: sd.y + 'px', width: sd.width + 'px', height: sd.head + 'px' });
  Object.assign(empty.style, { left: sd.x + 'px', top: (sd.y + sd.head) + 'px', width: sd.width + 'px', height: Math.max(0, sd.height - sd.head) + 'px' });
  Object.assign(grip.style, { left: (sd.x - 4) + 'px', top: sd.y + 'px', height: sd.height + 'px' });
}
function renderSide() {
  const st = S.side;
  $('#tb-side').classList.toggle('on', !!st && !st.ai);
  $('#tb-ai').classList.toggle('on', !!(st && st.ai));
  if (!st) { placeSide(); return; }
  setHTML($('#sh-ic'), st.url ? (st.favicon ? `<img src="${esc(st.favicon)}" alt="">` : icon('globe', 14)) : icon('sidepanel', 15));
  const title = st.url ? (st.loading ? 'Loading…' : st.title || hostOf(st.url)) : 'Side panel';
  if ($('#sh-title').textContent !== title) $('#sh-title').textContent = title;
  $('#sh-back').disabled = !st.canBack;
  $('#sh-back').hidden = $('#sh-reload').hidden = $('#sh-tab').hidden = !st.url;
  placeSide();
  if (!st.url && !st.editing && document.activeElement !== $('#se-url')) setTimeout(() => { if (S.side && !S.side.url) $('#se-url').focus(); }, 0);
}
$('#tb-side').onclick = () => send('side-toggle');
$('#tb-ai').onclick = () => send('ai-toggle');
$('#sh-close').onclick = () => send('side-close');
$('#sh-back').onclick = () => send('side-nav', 'back');
$('#sh-reload').onclick = () => send('side-nav', 'reload');
$('#sh-tab').onclick = () => send('side-to-tab');
$('#sh-title').onclick = () => {
  // Change the site: the empty state again, with the current site filled in.
  const v = (S.side && S.side.url) || '';
  send('side-edit', true);
  const i = $('#se-url'); i.value = v.replace(/^https?:\/\//, ''); setTimeout(() => { i.focus(); i.select(); }, 30);
};
const sideGo = () => { const v = $('#se-url').value.trim(); if (v) { send('side-set', v); $('#se-url').value = ''; } };
$('#se-go').onclick = sideGo;
$('#se-url').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') sideGo();
  if (e.key === 'Escape' && S.side && S.side.url) send('side-edit', false);
});
$('#se-cur').onclick = () => { const t = S.tabs.find(x => x.id === S.activeId); if (t && /^https?:/.test(t.url)) send('side-set', t.url); };
// Resize: dragging the panel's left edge (the UI comes on top while dragging, to see the mouse).
$('#side-grip').addEventListener('mousedown', (e) => {
  e.preventDefault();
  document.body.classList.add('side-resizing');
  send('side-resize-start');
  let w = 0, raf = 0;
  const move = (ev) => { w = window.innerWidth - ev.clientX; if (!raf) raf = requestAnimationFrame(() => { raf = 0; send('side-width', w, false); }); };
  const up = (ev) => {
    document.removeEventListener('mousemove', move); document.removeEventListener('mouseup', up);
    document.body.classList.remove('side-resizing');
    send('side-width', window.innerWidth - ev.clientX, true);
  };
  document.addEventListener('mousemove', move); document.addEventListener('mouseup', up);
});

window.drift.on('palette', ({ newTab }) => { preparePalette(newTab, !newTab); raiseOverlay('palette'); });
window.drift.on('panel', (name) => { if (panel !== name) togglePanel(name); if (name === 'downloads') send('downloads-seen'); });
window.drift.on('find-open', () => {
  $('#findbar').hidden = false;
  const i = $('#find-input'); setTimeout(() => { i.focus(); i.select(); if (i.value) send('find', i.value, true, false); }, 0);
});
let findWas = { active: 0, none: false };
window.drift.on('find-result', ({ active, matches }) => {
  const q = $('#find-input').value, fb = $('#findbar'), none = !!q && matches === 0;
  const cnt = $('#find-count'), txt = q ? `${active}/${matches}` : '';
  if (cnt.textContent !== txt) { cnt.textContent = txt; if (txt && matches && active !== findWas.active) rollIn(cnt, active > findWas.active); }
  fb.classList.toggle('nomatch', none);
  // Nothing found: the bar gives a little shake (once, when it first finds nothing).
  if (none && !findWas.none && motionOK()) fb.animate([{ transform: 'none' }, { transform: 'translateX(-5px)', offset: .18 }, { transform: 'translateX(5px)', offset: .4 }, { transform: 'translateX(-3px)', offset: .62 }, { transform: 'translateX(2px)', offset: .82 }, { transform: 'none' }], { duration: 380, easing: 'ease-out' });
  findWas = { active: matches ? active : 0, none };
});
// (Download start and progress are shown by renderDownloadIndicators.)
window.drift.on('download-done', ({ id, name, state }) => {
  if (state !== 'completed') { toast(`${icon('x')}<span>${state === 'cancelled' ? 'Cancelled' : 'Download failed'}: ${esc(name)}</span>`); return; }
  toast(`${icon('check')}<span>Downloaded ${esc(name)}</span>`, 6000, [
    { label: 'Open', run: () => { send('open-download', id); send('downloads-seen'); } },
    { label: 'Show in folder', run: () => { send('show-download', id); send('downloads-seen'); } },
  ]);
});

send('ready');
send('ext-list');
send('bm-list');


// ---------------------------------------------------------------------- site info (lock icon)
let siteData = null;
const fmtDate = (ms) => { try { return new Date(ms).toLocaleDateString([], { year: 'numeric', month: 'short', day: 'numeric' }); } catch { return ''; } };
function renderSiteInfo() {
  const d = siteData, box = $('#siteinfo');
  if (!d) { box.innerHTML = `<div class="si-sec">Site info isn't available for this page.</div>`; return; }
  const c = d.cert;
  const secure = d.secure && (!c || c.ok);
  const certHtml = !d.secure ? `<div class="si-warn">Information you send to this site (like passwords or card numbers) can be read by others on the network.</div>`
    : !c ? `<div class="si-row"><span class="n">Certificate details appear after the page loads over a new connection.</span></div>`
    : `<div class="si-kv">
        <span>Issued to</span><span>${esc(c.subject)}</span>
        <span>Issued by</span><span>${esc(c.issuer)}${c.issuerCN && c.issuerCN !== c.issuer ? ` (${esc(c.issuerCN)})` : ''}</span>
        <span>Valid</span><span>${esc(fmtDate(c.validStart))} – ${esc(fmtDate(c.validExpiry))}</span>
        <span>Fingerprint</span><span class="si-fp">${esc(c.fingerprint.replace(/^sha256\//, 'SHA-256 '))}</span>
        ${c.ok ? '' : `<span>Problem</span><span class="si-warn">${esc(c.error)}</span>`}
      </div>`;
  box.innerHTML = `
    <div class="si-head ${secure ? '' : 'insecure'}"><span class="si-ic">${icon(secure ? 'lock' : 'info', 16)}</span>
      <span style="min-width:0"><b>${esc(d.host)}</b><small>${secure ? 'Connection is secure' : d.secure ? 'Certificate problem' : 'Connection is not secure'}</small></span></div>
    <div class="si-sec"><h4>Connection</h4>${certHtml}</div>
    <div class="si-sec"><h4>Permissions</h4>
      ${d.perms.map(p => `<div class="si-row"><span>${esc(p.label)}</span>
        <select data-perm="${esc(p.perm)}" class="${p.value}">
          <option value="ask" ${p.value === 'ask' ? 'selected' : ''}>Ask</option>
          <option value="allow" ${p.value === 'allow' ? 'selected' : ''}>Allow</option>
          <option value="block" ${p.value === 'block' ? 'selected' : ''}>Block</option>
        </select></div>`).join('')}
    </div>
    <div class="si-sec"><h4>Privacy</h4>
      <div class="si-row"><span>Ads & trackers blocked</span><span class="n">${d.shields ? d.blocked.toLocaleString() + ' on this page' : 'Shields off for this site'}</span></div>
      <div class="si-row"><span>Cookies</span><span class="n">${d.cookies} stored by this site</span></div>
      ${d.zaps ? `<div class="si-row"><span>Hidden elements</span><span class="n">${d.zaps} hidden by you · <a href="#" id="si-unzap">Show again</a></span></div>` : ''}
      <button class="si-btn" id="si-clear">Clear cookies and site data</button>
    </div>`;
}
async function openSiteInfo() {
  const r = $('#a-icon').getBoundingClientRect(), box = $('#siteinfo');
  siteData = await window.drift.invoke('site-info');
  renderSiteInfo();
  box.style.left = Math.max(8, Math.min(window.innerWidth - 348, r.left - 6)) + 'px';
  box.style.top = (r.bottom + 10) + 'px';
  $('#siteinfo-wrap').hidden = false;
  raiseOverlay('siteinfo');
  setTimeout(() => box.focus({ preventScroll: true }), 0);
}
function closeSiteInfo() { pendingOverlay = null; $('#siteinfo-wrap').hidden = true; if (S && S.overlay === 'siteinfo') send('overlay', null); }
$('#siteinfo-wrap').addEventListener('mousedown', (e) => { if (e.target.id === 'siteinfo-wrap') closeSiteInfo(); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && S && S.overlay === 'siteinfo') closeSiteInfo(); });
$('#siteinfo').addEventListener('change', (e) => {
  const sel = e.target.closest('select[data-perm]'); if (!sel || !siteData) return;
  sel.className = sel.value;
  send('site-perm', siteData.origin, sel.dataset.perm, sel.value);
});
$('#siteinfo').addEventListener('click', async (e) => {
  const uz = e.target.closest('#si-unzap');
  if (uz && siteData) { e.preventDefault(); send('zap-clear', siteData.origin); uz.parentElement.textContent = 'Shown again — page reloaded'; return; }
  const b = e.target.closest('#si-clear'); if (!b || !siteData) return;
  b.disabled = true; b.textContent = 'Clearing…';
  const ok = await window.drift.invoke('site-clear', siteData.origin);
  b.textContent = ok ? 'Cleared — page reloaded' : "Couldn't clear site data";
  if (ok) { siteData.cookies = 0; const n = [...$('#siteinfo').querySelectorAll('.si-row')].find(r => r.textContent.includes('Cookies')); if (n) n.querySelector('.n').textContent = '0 stored by this site'; }
});


// ---------------------------------------------------------------------- sidebar hover (icon mode)
// With the sidebar collapsed to icons, resting the pointer on it opens the full sidebar over the
// page; moving off collapses it again. (Not while another menu or the command bar is open.)
let railTimer = 0, railCloseAfterDrag = false, railEndTimer = 0;
const railMode = () => S && S.settings.sidebarRail && !S.settings.sidebarHidden;
// Step 1, as soon as the pointer arrives: lay out the panel (still looks like the icon strip)
// and bring the sidebar above the page, so nothing heavy happens once the slide starts.
function prepRail() {
  if (!railMode() || (S.overlay && S.overlay !== 'railpeek')) return false;
  clearTimeout(railEndTimer); railEndTimer = 0;
  instantRail(() => document.body.classList.add('rail-open'));
  if (S.overlay !== 'railpeek') raiseOverlay('railpeek');
  return true;
}
// Step 2, after the hover pause: slide out (once the sidebar is actually above the page).
function openRail() {
  if (!prepRail()) return;
  railWant = true;
  if (S.overlay === 'railpeek') startRailSweep();
}
let railWant = false;
// Apply a class change to the sidebar without any transition (flush styles, then re-enable).
function instantRail(fn) {
  const b = document.body;
  b.classList.add('rail-noanim');
  fn();
  void $('#sidebar').offsetWidth;
  b.classList.remove('rail-noanim');
}
function startRailSweep() {
  requestAnimationFrame(() => {
    if (railWant && document.body.classList.contains('rail-open')) { document.body.classList.add('rail-in'); document.body.classList.remove('rail-closing'); }
  });
}
// Closing: slide back, then return to the icon layout and drop below the page.
function closeRail() {
  const b = document.body;
  railWant = false;
  if (!b.classList.contains('rail-open')) return;
  const wasIn = b.classList.contains('rail-in');
  if (wasIn) b.classList.add('rail-closing');   // keep the panel solid while it slides shut
  b.classList.remove('rail-in');
  clearTimeout(railEndTimer);
  railEndTimer = setTimeout(() => {
    railEndTimer = 0;
    if (b.classList.contains('rail-in') || railWant) return;
    instantRail(() => b.classList.remove('rail-open', 'rail-closing'));
    if (pendingOverlay && pendingOverlay.mode === 'railpeek') pendingOverlay = null;
    if (S && S.overlay === 'railpeek') send('overlay', null, true);
  }, wasIn ? 260 : 0);
}
// The slim sidebar no longer flies out on hover: the button at the top left switches between
// the slim and full sidebar. (Set to true to bring the hover flyout back.)
const RAIL_HOVER_FLYOUT = false;
$('#sidebar').addEventListener('mouseenter', () => {
  clearTimeout(railTimer);
  if (!railMode() || !RAIL_HOVER_FLYOUT) return;
  if (document.body.classList.contains('rail-in')) { railWant = true; clearTimeout(railEndTimer); railEndTimer = 0; return; }
  if (document.body.classList.contains('rail-closing')) { railWant = true; clearTimeout(railEndTimer); railEndTimer = 0; document.body.classList.add('rail-in'); document.body.classList.remove('rail-closing'); return; }   // back in while it was closing
  prepRail();
  railTimer = setTimeout(openRail, 150);
});
$('#sidebar').addEventListener('mouseleave', () => {
  clearTimeout(railTimer);
  if (!document.body.classList.contains('rail-open')) return;
  if (dragId != null || bmDrag != null) { railCloseAfterDrag = true; return; }
  if (!document.body.classList.contains('rail-in')) { closeRail(); return; }   // left before it opened
  railTimer = setTimeout(closeRail, 140);
});
function railAfterDrag() {
  if (!railCloseAfterDrag) return;
  railCloseAfterDrag = false;
  setTimeout(() => { if (!$('#sidebar').matches(':hover')) closeRail(); }, 50);
}
document.addEventListener('dragend', railAfterDrag);   // bookmark drags


// ---------------------------------------------------------------------- bookmark folder dropdowns
// Drift's own menus (not native ones) so middle-click works: click opens, middle-click opens in
// a background tab (the menu stays open to pick more), Ctrl/Shift+click opens a new tab.
// Subfolders open to the side on hover.
const bmPops = [];   // open panels, one per folder level
function bmPopHtml(items, folder) {
  const links = items.filter(c => c.type === 'link');
  const rows = items.map(it => `<div class="bp-row ${it.type === 'folder' ? 'folder' : ''}" data-bp="${esc(it.id)}" title="${esc(it.type === 'folder' ? it.title : (it.title ? it.title + '\n' : '') + it.url)}">
      <span class="bp-ic">${bmIcon(it)}</span><span class="bp-t">${esc(it.title || it.url || 'Folder')}</span>${it.type === 'folder' ? `<span class="bp-more">${icon('more', 12)}</span>` : ''}</div>`).join('');
  return (rows || `<div class="bp-empty">(empty)</div>`)
    + (folder && links.length ? `<div class="bp-sep"></div><div class="bp-row bp-all" data-bp-all="${esc(folder.id)}"><span class="bp-ic">${icon('ext', 14)}</span><span class="bp-t">Open all (${links.length})</span></div>` : '');
}
function openBmPopup(items, x, y, folder, level = 0) {
  closeBmPopups(false, level);
  const wrap = $('#bmpop-wrap');
  const el = document.createElement('div');
  el.className = 'bmpop'; el.tabIndex = -1; el.dataset.level = String(level);
  el.innerHTML = bmPopHtml(items, folder);
  wrap.append(el); wrap.hidden = false;
  const w = 260, maxH = window.innerHeight - y - 12;
  el.style.maxHeight = Math.max(160, maxH) + 'px';
  el.style.left = Math.max(6, Math.min(window.innerWidth - w - 6, x)) + 'px';
  el.style.top = y + 'px';
  bmPops[level] = el;
  if (level === 0) { raiseOverlay('bmpop'); setTimeout(() => el.focus({ preventScroll: true }), 0); }
}
function closeBmPopups(fromRender, fromLevel = 0) {
  while (bmPops.length > fromLevel) { const p = bmPops.pop(); if (p) p.remove(); }
  if (fromLevel === 0) {
    $('#bmpop-wrap').hidden = true;
    if (!fromRender) { if (pendingOverlay && pendingOverlay.mode === 'bmpop') pendingOverlay = null; if (S && S.overlay === 'bmpop') send('overlay', null); }
  }
}
let bpHoverTimer = 0;
$('#bmpop-wrap').addEventListener('mousedown', (e) => {
  if (e.target.id === 'bmpop-wrap') { closeBmPopups(false); return; }
  if (e.button === 1 && e.target.closest('[data-bp]')) e.preventDefault();   // no autoscroll
});
$('#bmpop-wrap').addEventListener('click', (e) => {
  const all = e.target.closest('[data-bp-all]');
  if (all) { send('bm-open-background', all.dataset.bpAll); closeBmPopups(false); return; }
  const row = e.target.closest('[data-bp]'); if (!row) return;
  const it = findBm(row.dataset.bp); if (!it) return;
  if (it.type === 'folder') { openSub(row, it); return; }
  send('bm-open', it.id, e.ctrlKey || e.metaKey || e.shiftKey);
  closeBmPopups(false);
});
$('#bmpop-wrap').addEventListener('auxclick', (e) => {
  if (e.button !== 1) return;
  const row = e.target.closest('[data-bp]'); if (!row) return;
  e.preventDefault();
  send('bm-open-background', row.dataset.bp);
  row.classList.add('opened'); setTimeout(() => row.classList.remove('opened'), 600);
});
$('#bmpop-wrap').addEventListener('contextmenu', (e) => {
  const row = e.target.closest('[data-bp]'); if (!row) return;
  e.preventDefault(); send('bm-menu', row.dataset.bp);
});
function openSub(row, it) {
  const level = Number(row.closest('.bmpop').dataset.level) + 1;
  const r = row.getBoundingClientRect();
  const x = r.right + 262 > window.innerWidth ? r.left - 262 : r.right + 2;
  openBmPopup(it.children, x, r.top - 5, it, level);
  row.closest('.bmpop').querySelectorAll('.bp-row.open').forEach(x => x.classList.remove('open'));
  row.classList.add('open');
}
$('#bmpop-wrap').addEventListener('mouseover', (e) => {
  const row = e.target.closest('.bp-row'); if (!row) return;
  { const it = row.dataset.bp && findBm(row.dataset.bp); if (it && it.type !== 'folder') warm({ url: it.url }); }
  clearTimeout(bpHoverTimer);
  const pop = row.closest('.bmpop'), level = Number(pop.dataset.level);
  bpHoverTimer = setTimeout(() => {
    const it = row.dataset.bp && findBm(row.dataset.bp);
    if (it && it.type === 'folder') { if (!row.classList.contains('open')) openSub(row, it); }
    else if (bmPops.length > level + 1) { closeBmPopups(false, level + 1); pop.querySelectorAll('.bp-row.open').forEach(x => x.classList.remove('open')); }
  }, 220);
});
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && S && S.overlay === 'bmpop') closeBmPopups(false); });

// ---------------------------------------------------------------------- files dropped on Drift
// Files from Explorer dropped on the sidebar or toolbar open in new tabs (on a page, the page
// itself opens them, like Chrome).
const draggingFiles = (e) => e.dataTransfer && [...e.dataTransfer.types].includes('Files');
document.addEventListener('dragover', (e) => {
  if (!draggingFiles(e)) return;
  e.preventDefault(); e.dataTransfer.dropEffect = 'copy';
  document.body.classList.add('file-over');
});
document.addEventListener('dragleave', (e) => { if (!e.relatedTarget) document.body.classList.remove('file-over'); });
document.addEventListener('drop', (e) => {
  document.body.classList.remove('file-over');
  if (!draggingFiles(e)) return;
  e.preventDefault();
  const paths = [...e.dataTransfer.files].map(f => window.drift.pathForFile(f)).filter(Boolean);
  if (paths.length) send('open-files', paths);
});

// ---------------------------------------------------------------------- cast to TV
// The popover under the cast button: pick a TV, then it's the remote (play, seek, volume, stop).
let castS = { devices: [], s: null }, castTick = 0, castDrag = false;
const castFmt = (t) => { t = Math.max(0, Math.floor(t || 0)); const h = Math.floor(t / 3600), m = Math.floor(t / 60) % 60, s = t % 60; return (h ? h + ':' + String(m).padStart(2, '0') : m) + ':' + String(s).padStart(2, '0'); };
function castNow() { const s = castS.s; if (!s) return 0; const t = s.time + (s.state === 'PLAYING' ? (Date.now() - s.at) / 1000 : 0); return s.duration ? Math.min(t, s.duration) : t; }
function castButton() {
  const b = $('#tb-cast'), s = castS.s;
  b.hidden = !s && $('#castpop-wrap').hidden;
  b.classList.toggle('on', !!s && s.state !== 'error');
  b.title = s ? (s.state === 'error' ? 'Casting failed' : `Casting to ${s.dev}`) : 'Cast to TV';
  // Connecting: rings ripple out from the button. Once the TV picks it up, the icon pops and stays lit.
  const conn = !!s && s.state === 'connecting', was = b.classList.contains('connecting');
  b.classList.toggle('connecting', conn && motionOK());
  if (was && !conn && s && s.state !== 'error' && motionOK()) { const sv = b.querySelector('svg'); if (sv) sv.animate([{ transform: 'scale(.6)' }, { transform: 'scale(1.2)', offset: .6 }, { transform: 'none' }], { duration: 420, easing: 'cubic-bezier(.3,1.4,.5,1)' }); }
}
window.drift.on('cast', (c) => { castS = c || { devices: [], s: null }; castButton(); if (!$('#castpop-wrap').hidden && !castDrag) renderCast(); });
window.drift.on('cast-open', () => openCastPop());
function openCastPop() {
  $('#castpop-wrap').hidden = false; castButton();
  const r = $('#tb-cast').getBoundingClientRect(), m = $('#castpop');
  const right = r.width ? r.right : window.innerWidth - 120, bottom = r.width ? r.bottom : 44;
  m.style.left = Math.max(8, Math.min(window.innerWidth - 328, right - 300)) + 'px';
  m.style.top = (bottom + 8) + 'px';
  renderCast(); send('cast-sync');
  raiseOverlay('castpop');
  clearInterval(castTick); castTick = setInterval(castTime, 500);
  setTimeout(() => m.focus({ preventScroll: true }), 0);
}
function closeCastPop(quiet) {
  clearInterval(castTick); castTick = 0;
  $('#castpop-wrap').hidden = true; castButton();
  if (quiet) return;
  pendingOverlay = null; if (S && S.overlay === 'castpop') send('overlay', null);
}
function castTime() {
  const s = castS.s; if (!s || castDrag) return;
  const t = $('#cp-time'), sk = $('#cp-seek');
  if (t) t.textContent = s.live ? 'Live' : castFmt(castNow()) + (s.duration ? ' / ' + castFmt(s.duration) : '');
  if (sk) sk.value = castNow();
}
function renderCast() {
  const m = $('#castpop'), s = castS.s;
  if (s) {
    const busy = s.state === 'connecting' || s.state === 'BUFFERING' || s.state === 'LOADING';
    const what = s.state === 'error' ? `<div class="cp-err">${esc(s.error || "Couldn't cast")}</div>`
      : s.state === 'connecting' ? '<div class="cp-sub">Connecting…</div>'
      : `<div class="cp-row">
          <button class="cp-play" id="cp-play" title="${s.state === 'PLAYING' ? 'Pause' : 'Play'} (Space)">${icon(s.state === 'PLAYING' ? 'pause' : 'play', 18)}</button>
          <span class="cp-time" id="cp-time"></span>${busy ? '<span class="cp-spin"></span>' : ''}
        </div>
        ${!s.live && s.duration ? `<input type="range" id="cp-seek" class="cp-range" min="0" max="${s.duration}" step="1" value="${castNow()}">` : ''}
        <div class="cp-row cp-vol">
          <button class="cp-ic" id="cp-mute" title="${s.muted ? 'Unmute' : 'Mute'} the TV">${icon(s.muted ? 'muted' : 'sound', 16)}</button>
          <input type="range" id="cp-vol" class="cp-range" min="0" max="1" step="0.02" value="${s.muted ? 0 : (s.volume ?? 0.5)}" ${s.volume == null ? 'disabled' : ''}>
        </div>`;
    m.innerHTML = `<div class="cp-head">${icon('cast', 16)}<span>${s.state === 'error' ? 'Cast to' : 'Casting to'} <b>${esc(s.dev)}</b></span></div>
      <div class="cp-title" title="${esc(s.title)}">${esc(s.title)}</div>
      ${what}
      <div class="cp-foot">
        ${s.state === 'error' ? `<button class="cp-btn" id="cp-retry">Try again</button><button class="cp-btn ghost" id="cp-close">Close</button>`
          : `<button class="cp-btn ghost" id="cp-tab">Go to tab</button><button class="cp-btn" id="cp-stop">Stop casting</button>`}
      </div>`;
    castTime();
    const on = (id, f) => { const e = $('#' + id); if (e) e.onclick = f; };
    on('cp-play', () => send('cast-cmd', s.state === 'PLAYING' ? 'pause' : 'play'));
    on('cp-mute', () => send('cast-cmd', 'mute'));
    on('cp-stop', () => { send('cast-cmd', 'stop'); });
    on('cp-tab', () => { send('cast-tab'); closeCastPop(); });
    on('cp-retry', () => send('cast-to', s.devId));
    on('cp-close', () => { send('cast-cmd', 'dismiss'); closeCastPop(); });
    const seek = $('#cp-seek'), vol = $('#cp-vol');
    if (seek) {
      seek.oninput = () => { castDrag = true; $('#cp-time').textContent = castFmt(+seek.value) + ' / ' + castFmt(s.duration); };
      seek.onchange = () => { castDrag = false; send('cast-cmd', 'seek', +seek.value); };
    }
    if (vol) { vol.oninput = () => { castDrag = true; }; vol.onchange = () => { castDrag = false; send('cast-cmd', 'volume', +vol.value); }; }
    return;
  }
  const devs = (castS.devices || []).slice().sort((a, b) => (a.speaker - b.speaker) || a.name.localeCompare(b.name));
  m.innerHTML = `<div class="cp-head">${icon('cast', 16)}<span>Cast this tab's video to</span></div>
    <div class="cp-list">${devs.map(d => `<button class="cp-dev" data-id="${esc(d.id)}"><span class="cp-dev-ic">${icon(d.speaker ? 'sound' : 'desktop', 16)}</span><span><b>${esc(d.name)}</b><small>${d.speaker ? 'Speaker · sound only' : esc(d.model || 'TV')}</small></span></button>`).join('')}</div>
    ${castS.scanning ? '<div class="cp-sub"><span class="cp-spin"></span>Looking for TVs on your network…</div>'
      : !devs.length ? '<div class="cp-sub">No TVs found. The TV (Chromecast or Google TV) and this PC need to be on the same Wi-Fi.</div>' : ''}
    <div class="cp-foot"><span class="cp-note">Copy-protected video (Netflix, Disney+) can't be cast.</span>${castS.scanning ? '' : '<button class="cp-btn ghost" id="cp-scan">Search again</button>'}</div>`;
  m.querySelectorAll('.cp-dev').forEach(b => b.onclick = () => send('cast-to', b.dataset.id));
  const sc = $('#cp-scan'); if (sc) sc.onclick = () => send('cast-scan');
}
$('#tb-cast').onclick = (e) => { e.stopPropagation(); if (!$('#castpop-wrap').hidden) closeCastPop(); else openCastPop(); };
$('#castpop-wrap').addEventListener('mousedown', (e) => { if (e.target.id === 'castpop-wrap') closeCastPop(); });
document.addEventListener('pointerup', () => { if (castDrag) setTimeout(() => { castDrag = false; }, 0); });
document.addEventListener('keydown', (e) => {
  if ($('#castpop-wrap').hidden) return;
  if (e.key === 'Escape') closeCastPop();
  else if (e.key === ' ' && castS.s && !e.target.closest('input')) { e.preventDefault(); send('cast-cmd', castS.s.state === 'PLAYING' ? 'pause' : 'play'); }
});

// ---------------------------------------------------------------------- Drift's question boxes
// In place of Windows' plain message boxes (save password, delete?, add extension?…): a dialog in
// the window, or for save password and site permissions a small card under the address bar that
// leaves the page usable. Several at once wait their turn. Enter = the suggested button, Esc = cancel.
const askQ = []; let askCur = null;
window.drift.on('ask', (a) => { askQ.push(a); if (!askCur) nextAsk(); });
function nextAsk() {
  askCur = askQ.shift() || null;
  if (!askCur) { hideAsk(); return; }
  renderAsk(askCur);
  raiseOverlay('ask');
}
function hideAsk() {
  $('#ask-wrap').hidden = true;
  if (pendingOverlay && pendingOverlay.mode === 'ask') pendingOverlay = null;
  if (S && S.overlay === 'ask') send('overlay', null);
}
// Another popup (the command bar, a menu) can take over the window for a moment: the question
// waits underneath and comes back when that closes.
function syncAsk() {
  if (!askCur) return;
  const mine = S.overlay === 'ask' || (pendingOverlay && pendingOverlay.mode === 'ask');
  $('#ask-wrap').hidden = !mine;
  if (!S.overlay && !pendingOverlay) { $('#ask-wrap').hidden = false; raiseOverlay('ask'); }
}
function renderAsk(a) {
  const w = $('#ask-wrap'), box = $('#ask');
  w.className = a.kind === 'card' ? 'card' : 'dialog';
  const glyph = a.img ? `<img class="ask-img" src="${esc(a.img)}" alt="">`
    : `<span class="ask-ic t-${esc(a.type || 'none')}">${icon(a.glyph || 'info', 18)}</span>`;
  // The suggested button is the bright one. On a warning, a destructive choice ("Delete") is
  // red: filled when it's the suggested one, red text when the safe choice is.
  const btns = a.buttons.map((t, i) => {
    const risky = a.type === 'warning' && i !== a.cancelId;
    const own = Array.isArray(a.looks) ? a.looks[i] : undefined;   // a question can pick each button's look
    const cls = ['primary', 'danger', 'risky', ''].includes(own) ? own : i === a.defaultId ? (risky ? 'danger' : 'primary') : (risky ? 'risky' : '');
    return `<button type="button" data-i="${i}" class="${cls}">${esc(t)}</button>`;
  });
  box.innerHTML = `
    <div class="ask-head">${glyph}<div class="ask-text">
      ${a.title && a.kind === 'card' ? `<div class="ask-kicker">${esc(a.title)}</div>` : ''}
      <div class="ask-msg">${esc(a.message || a.title || '')}</div>
      ${a.detail ? `<div class="ask-detail">${esc(a.detail)}</div>` : ''}
    </div>${a.kind === 'card' ? `<button type="button" class="ask-x" data-i="${a.cancelId}" title="Close (Esc)">${icon('x', 14)}</button>` : ''}</div>
    ${a.checkbox ? `<label class="ask-check"><input type="checkbox" ${a.checked ? 'checked' : ''}><span>${esc(a.checkbox)}</span></label>` : ''}
    <div class="ask-btns">${a.kind === 'card' ? '' : '<span class="grow"></span>'}${btns.join('')}</div>`;
  placeAsk();
  w.hidden = false;
  setTimeout(() => { const d = box.querySelector(`.ask-btns [data-i="${a.defaultId}"]`) || box; d.focus({ preventScroll: true }); }, 30);
}
// The card sits at the top right of the page, under the toolbar.
function placeAsk() {
  const box = $('#ask');
  if ($('#ask-wrap').className !== 'card') { box.style.left = box.style.top = ''; return; }
  box.style.left = Math.max(8, content.x + content.width - 384 - 12) + 'px';
  box.style.top = (content.y + 10) + 'px';
}
function answerAsk(i) {
  const a = askCur; if (!a) return;
  const cb = $('#ask .ask-check input');
  send('ask-reply', a.id, i, cb ? cb.checked : undefined);
  askCur = null;
  if (askQ.length) nextAsk(); else hideAsk();
}
$('#ask').addEventListener('click', (e) => { const b = e.target.closest('[data-i]'); if (b) answerAsk(Number(b.dataset.i)); });
$('#ask').addEventListener('keydown', (e) => {
  if (!askCur) return;
  if (e.key === 'Escape') { e.preventDefault(); answerAsk(askCur.cancelId); }
  else if (e.key === 'Enter' && !e.target.closest('button')) { e.preventDefault(); answerAsk(askCur.defaultId); }
});
// Clicking outside: the card counts that as "not now"; a dialog stays until answered.
$('#ask-wrap').addEventListener('mousedown', (e) => { if (e.target.id === 'ask-wrap' && askCur && askCur.kind === 'card') answerAsk(askCur.cancelId); });
window.drift.on('layout', () => { if (askCur) placeAsk(); });


// ---------------------------------------------------------------------------
// Small one-off animations (each plays once, when you do something; none run otherwise).
// Settings → Look → Animations turns them off.
// ---------------------------------------------------------------------------
let starTab = null, bumpAt = 0;
// The blocked counter: a little bounce when it goes up (at most every 0.7 s, pages block in bursts).
function bumpCount(el, v) {
  const old = parseInt(el.textContent, 10) || 0, now = parseInt(v, 10) || 0;
  el.textContent = v;
  if (now > old && old > 0 && motionOK() && Date.now() - bumpAt > 700) {
    bumpAt = Date.now();
    rollIn(el, true);
    const ic = el.parentElement && el.parentElement.querySelector('span');
    if (ic) ic.animate([{ transform: 'none' }, { transform: 'translateY(-2px) rotate(-10deg)', offset: .3 }, { transform: 'none' }], { duration: 380, easing: 'ease-out' });
  }
}
// Bookmarking (Ctrl+D or the star): the star pops in with a few sparks.
function popStar(star) {
  if (!motionOK()) return;
  star.animate([{ transform: 'scale(.3) rotate(-50deg)' }, { transform: 'scale(1.3) rotate(8deg)', offset: .55 }, { transform: 'none' }], { duration: 460, easing: 'cubic-bezier(.3,1.4,.5,1)' });
  const r = star.getBoundingClientRect(), cx = r.left + r.width / 2, cy = r.top + r.height / 2;
  for (let k = 0; k < 7; k++) {
    const a = (k / 7) * Math.PI * 2 - Math.PI / 2, d = 16 + (k % 2) * 6;
    const s = document.createElement('i'); s.className = 'spark';
    Object.assign(s.style, { left: cx - 2.5 + 'px', top: cy - 2.5 + 'px' });
    document.body.append(s);
    s.animate([{ transform: 'translate(0,0) scale(1)', opacity: 1 }, { transform: `translate(${Math.cos(a) * d}px, ${Math.sin(a) * d}px) scale(.3)`, opacity: 0 }],
      { duration: 520, easing: 'cubic-bezier(.2,.8,.3,1)' }).finished.then(() => s.remove(), () => s.remove());
  }
}
// A download starting: an arrow arcs from the address bar into the downloads button, which
// then fills with its progress ring.
function flyDownload() {
  const to = $('#tb-dl').hidden ? $('#btn-downloads') : $('#tb-dl');
  const bar = [$('#addr'), $('#urlbar')].find(e => e && e.offsetParent);
  if (!motionOK() || !to || !bar || !to.offsetParent) return;
  const a = bar.getBoundingClientRect(), b = to.getBoundingClientRect();
  const x0 = a.left + a.width * .5, y0 = a.top + a.height / 2, x1 = b.left + b.width / 2, y1 = b.top + b.height / 2;
  const f = document.createElement('div'); f.className = 'dl-fly'; f.innerHTML = icon('download', 16);
  Object.assign(f.style, { left: x0 - 14 + 'px', top: y0 - 14 + 'px' });
  document.body.append(f);
  const dx = x1 - x0, dy = y1 - y0, lift = Math.min(60, Math.abs(dx) * .25 + 20);
  f.animate([{ transform: 'translate(0,0) scale(.6)', opacity: 0 }, { transform: `translate(${dx * .5}px, ${dy * .5 - lift}px) scale(1.15)`, opacity: 1, offset: .45 },
    { transform: `translate(${dx}px, ${dy}px) scale(.5)`, opacity: .4 }], { duration: 620, easing: 'cubic-bezier(.45,0,.4,1)' })
    .finished.then(() => { f.remove(); to.animate([{ transform: 'scale(1)' }, { transform: 'scale(1.25)', offset: .35 }, { transform: 'scale(1)' }], { duration: 360, easing: 'ease-out' }); }, () => f.remove());
}
// Reload: the arrow spins once.
document.addEventListener('click', (e) => {
  const b = e.target.closest && e.target.closest('[data-nav="reload"], #sh-reload');
  const ic = b && b.querySelector('svg');
  if (ic && motionOK()) ic.animate([{ transform: 'rotate(0)' }, { transform: 'rotate(360deg)' }], { duration: 480, easing: 'cubic-bezier(.4,0,.2,1)' });
}, true);

let lastActiveId = null;
function slideSelection(from) {
  if (!from || !from.height) return;
  const list = $('#tablist'), to = list.querySelector(`[data-id="${S.activeId}"]`);
  if (!to) return;
  const r = to.getBoundingClientRect(), lr = list.getBoundingClientRect();
  if (!r.height || Math.abs(r.top - from.top) < 2 || r.bottom < lr.top || r.top > lr.bottom) return;
  const pill = document.createElement('div'); pill.className = 'sel-pill keep';
  Object.assign(pill.style, { left: (r.left - lr.left + list.scrollLeft) + 'px', top: (r.top - lr.top + list.scrollTop) + 'px', width: r.width + 'px', height: r.height + 'px' });
  list.appendChild(pill);
  to.classList.add('sel-arriving');
  pill.animate([{ transform: `translateY(${from.top - r.top}px)` }, { transform: 'none' }], { duration: 230, easing: 'cubic-bezier(.3,1.15,.4,1)' })
    .finished.then(() => { pill.remove(); to.classList.remove('sel-arriving'); }, () => { pill.remove(); to.classList.remove('sel-arriving'); });
}
// Changing theme or accent colour: the new colours spread out in a circle from where you clicked.
let themeKey = null, lastClick = null;
document.addEventListener('pointerdown', (e) => { lastClick = { x: e.clientX, y: e.clientY, at: Date.now() }; }, true);
function themeChanging(s) {
  const k = JSON.stringify([s.themeInfo && s.themeInfo.accent, s.themeInfo && s.themeInfo.tint, s.themeInfo && s.themeInfo.palette, s.dark, s.settings && s.settings.accent]);
  const was = themeKey; themeKey = k;
  return was !== null && was !== k;
}
function withThemeWipe(fn) {
  if (!document.startViewTransition || !motionOK()) return fn();
  const c = lastClick && Date.now() - lastClick.at < 3000 ? lastClick : { x: innerWidth - 40, y: 20 };
  document.documentElement.style.setProperty('--wx', c.x + 'px'); document.documentElement.style.setProperty('--wy', c.y + 'px');
  document.documentElement.style.setProperty('--wr', Math.hypot(Math.max(c.x, innerWidth - c.x), Math.max(c.y, innerHeight - c.y)) + 'px');
  document.startViewTransition(fn);
}

// Tabs playing sound: three bouncing bars instead of a still speaker (muted shows the crossed-out one).
function audioIcon(t, size) {
  if (t.muted || !t.audible || !motionOK()) return icon(t.muted ? 'muted' : 'sound', size);
  return `<span class="eq" style="--s:${size}px"><i></i><i></i><i></i></span>`;
}
// Switching workspaces: the tab list slides in from the side of the workspace you went to.
let lastWs;
function slideWorkspace(from, to) {
  const ids = (S.settings.wsList || []).map(w => w.id), dir = ids.indexOf(to) >= ids.indexOf(from) ? 1 : -1;
  $('#tablist').animate([{ transform: `translateX(${dir * 46}px)`, opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 260, easing: 'cubic-bezier(.2,.8,.3,1)' });
  const on = document.querySelector('#ws-bar .ws.on'); if (on) on.animate([{ transform: 'scale(.8)' }, { transform: 'scale(1.12)', offset: .5 }, { transform: 'none' }], { duration: 320, easing: 'ease-out' });
}
// A number changing (zoom level, blocked count): the new value rolls in from below or above.
function rollIn(el, up) {
  if (!el || !motionOK()) return;
  el.animate([{ transform: `translateY(${up ? 70 : -70}%)`, opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 240, easing: 'cubic-bezier(.2,.8,.3,1)' });
}
let zoomWas = {}, palKeys = new Set(), dlWasActive = false;
// Page loading: a thin accent line along the top of the page creeps across, then shoots to the
// end and fades when the page is done. Switching tabs shows the new tab's state without animating.
let loadState = { tab: null, on: false }, loadTimer = 0;
function loadLine(on, tab) {
  const el = $('#load-line'), bar = el.firstElementChild;
  if (!motionOK()) { el.className = ''; loadState = { tab, on }; return; }
  if (tab !== loadState.tab) {
    clearTimeout(loadTimer); el.className = on ? 'go instant' : '';
    if (on) { void bar.offsetWidth; el.className = 'go'; }
  } else if (on && !loadState.on) { clearTimeout(loadTimer); el.className = 'reset'; void bar.offsetWidth; el.className = 'go'; }
  else if (!on && loadState.on) { el.className = 'done'; clearTimeout(loadTimer); loadTimer = setTimeout(() => { if (el.className === 'done') el.className = ''; }, 500); }
  loadState = { tab, on };
}
function tickDownload() {
  const b = $('#tb-dl').hidden ? $('#btn-downloads') : $('#tb-dl');
  if (!motionOK() || !b || !b.offsetParent) return;
  const r = b.getBoundingClientRect(), t = document.createElement('div'); t.className = 'dl-tick';
  t.innerHTML = '<svg viewBox="0 0 24 24" width="22" height="22"><circle cx="12" cy="12" r="10"/><path d="M7.5 12.5l3 3 6-6.5"/></svg>';
  Object.assign(t.style, { left: r.left + r.width / 2 - 11 + 'px', top: r.top + r.height / 2 - 11 + 'px' });
  document.body.append(t);
  setTimeout(() => t.remove(), 1400);
}

// ---------------------------------------------------------------------------
// Site colour: a soft glow in the corner of the sidebar and toolbar takes the colour of the site
// you're on, and drifts to the next site's colour as you switch tabs (Settings → Look).
const glowCache = new Map();
function iconColour(src) {
  if (glowCache.has(src)) return Promise.resolve(glowCache.get(src));
  return new Promise((done) => {
    const img = new Image();
    img.onload = () => {
      let out = null;
      try {
        const c = document.createElement('canvas'); c.width = c.height = 16;
        const x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(img, 0, 0, 16, 16);
        const d = x.getImageData(0, 0, 16, 16).data;
        // Average the colourful pixels (greys and see-through ones count for little).
        let r = 0, g = 0, b = 0, w = 0;
        for (let i = 0; i < d.length; i += 4) {
          const mx = Math.max(d[i], d[i + 1], d[i + 2]), mn = Math.min(d[i], d[i + 1], d[i + 2]);
          const k = (d[i + 3] / 255) * Math.pow((mx - mn) / 255, 1.5) * (mx > 30 ? 1 : 0);
          r += d[i] * k; g += d[i + 1] * k; b += d[i + 2] * k; w += k;
        }
        if (w > 3) out = vivid(r / w, g / w, b / w);
      } catch {}
      if (glowCache.size > 300) glowCache.clear();
      glowCache.set(src, out); done(out);
    };
    img.onerror = () => { glowCache.set(src, null); done(null); };
    img.src = src;
  });
}
// The same hue, brightened to a pleasant glow (so dark or washed-out icons still give a colour).
function vivid(r, g, b) {
  r /= 255; g /= 255; b /= 255;
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2, dd = mx - mn;
  let h = 0;
  if (dd) h = mx === r ? ((g - b) / dd) % 6 : mx === g ? (b - r) / dd + 2 : (r - g) / dd + 4;
  return `hsl(${Math.round(h * 60 + 360) % 360} ${Math.round(Math.max(58, Math.min(90, (dd / (1 - Math.abs(2 * l - 1) || 1)) * 100)))}% 56%)`;
}
let glowFor = null;
function siteGlow() {
  const on = S.settings.siteGlow !== false, act = S.tabs.find(t => t.id === S.activeId);
  const src = on && act && /^data:image\//.test(act.favicon || '') ? act.favicon : '';
  if (src === glowFor) return;
  glowFor = src;
  const el = $('#site-glow');
  if (!src) { el.style.setProperty('--site', 'transparent'); return; }
  iconColour(src).then((c) => { if (glowFor === src) el.style.setProperty('--site', c || 'transparent'); });
}
// Opening Drift: the sidebar's rows and the toolbar arrive in a quick cascade.
function playIntro() {
  if (!motionOK()) return;
  const ease = 'cubic-bezier(.2,.8,.3,1)';
  const rows = [...document.querySelectorAll('#essentials > *, #tablist > .tab, #tablist > .folder')].filter(e => e.offsetParent).slice(0, 16);
  rows.forEach((el, n) => el.animate([{ opacity: 0, transform: 'translateX(-14px)' }, { opacity: 1, transform: 'none' }], { duration: 320, delay: 60 + n * 26, easing: ease, fill: 'backwards' }));
  const bar = $('#titlebar'); if (bar) bar.animate([{ opacity: 0, transform: 'translateY(-8px)' }, { opacity: 1, transform: 'none' }], { duration: 360, easing: ease });
}
// Dragging a tab: a lifted copy follows the pointer, tilted a little, and settles when you let go.
let lift = null;
function liftTab(el, e) {
  if (!motionOK()) return;
  const r = el.getBoundingClientRect(), c = el.cloneNode(true);
  c.classList.remove('dragging', 'active'); c.classList.add('drag-lift');
  Object.assign(c.style, { width: r.width + 'px', height: r.height + 'px', left: r.left + 'px', top: r.top + 'px' });
  document.body.append(c);
  lift = { c, dx: e.clientX - r.left, dy: e.clientY - r.top, home: r };
  c.animate([{ transform: 'none', boxShadow: 'none' }, { transform: 'rotate(-2deg) scale(1.04)' }], { duration: 160, easing: 'ease-out', fill: 'forwards' });
}
function moveLift(e) {
  if (!lift) return;
  lift.c.style.left = e.clientX - lift.dx + 'px'; lift.c.style.top = e.clientY - lift.dy + 'px';
}
function dropLift(cancelled) {
  if (!lift) return;
  const { c, home } = lift; lift = null;
  const to = cancelled ? home : null, cr = c.getBoundingClientRect();
  const dx = to ? to.left - cr.left : 0, dy = to ? to.top - cr.top : 0;
  c.getAnimations().forEach(a => a.cancel());
  c.animate([{ transform: 'rotate(-2deg) scale(1.04)', opacity: 1 }, { transform: `translate(${dx}px, ${dy}px)`, opacity: 0 }], { duration: cancelled ? 220 : 160, easing: 'ease-in' })
    .finished.then(() => c.remove(), () => c.remove());
}

// ---------------------------------------------------------------------------
let morphFrom = null, addrWas = {}, navDir = { d: 1, at: 0 }, sweepOK = false, bmKnown = null, starAt = 0;
const dlStates = new Map(), dlFresh = new Map();
// Back / forward: the arrow nudges the way you went, and the address slides in from that side.
document.addEventListener('click', (e) => {
  const b = e.target.closest && e.target.closest('[data-nav="back"], [data-nav="forward"]');
  if (!b) return;
  const d = b.dataset.nav === 'back' ? -1 : 1; navDir = { d, at: Date.now() };
  const ic = b.querySelector('svg');
  if (ic && motionOK()) ic.animate([{ transform: 'none' }, { transform: `translateX(${d * 4}px)`, offset: .35 }, { transform: 'none' }], { duration: 300, easing: 'ease-out' });
}, true);
// The command bar grows out of the address field you clicked: a panel stretches from the field
// to the bar's size, and the bar's contents fade in as it lands.
function morphPalette(from) {
  if (!motionOK() || !from.offsetParent) return;
  const pal = $('#palette'), a = from.getBoundingClientRect();
  pal.classList.add('morphing');
  requestAnimationFrame(() => {
    const b = pal.getBoundingClientRect();
    if (!b.width) { pal.classList.remove('morphing'); return; }
    if (paletteAnchored) {   // the dropdown under the address field: it unfolds downward out of the field
      pal.animate([{ clipPath: `inset(0 0 ${Math.max(0, b.height - a.height - 8)}px 0 round 12px)` }, { clipPath: 'inset(0 0 0 0 round 12px)' }], { duration: 280, delay: 30, easing: 'cubic-bezier(.3,.9,.3,1)', fill: 'backwards' })
        .finished.finally(() => pal.classList.remove('morphing'));
      return;
    }
    const g = document.createElement('div'); g.className = 'morph-ghost';
    Object.assign(g.style, { left: b.left + 'px', top: b.top + 'px', width: b.width + 'px', height: b.height + 'px' });
    document.body.append(g);
    const ease = 'cubic-bezier(.3,.9,.3,1)', T = 300;
    g.animate([{ clipPath: `inset(${a.top - b.top}px ${b.right - a.right}px ${b.bottom - a.bottom}px ${a.left - b.left}px round 10px)`, opacity: 1 },
      { clipPath: 'inset(0 0 0 0 round 16px)', opacity: 1, offset: .8 }, { clipPath: 'inset(0 0 0 0 round 16px)', opacity: 0 }], { duration: T, delay: 40, easing: ease, fill: 'backwards' })
      .finished.then(() => g.remove(), () => g.remove());
    pal.animate([{ opacity: 0, transform: 'translateY(-4px)' }, { opacity: 0, offset: .45 }, { opacity: 1, transform: 'none' }], { duration: T, delay: 40, easing: ease, fill: 'backwards' })
      .finished.finally(() => pal.classList.remove('morphing'));
  });
}
// A page you just bookmarked: a little copy of it flies from the star to its place in the bar.
function flyBookmark(id) {
  const star = $('#a-star'), to = document.querySelector(`#bm-items [data-bm="${CSS.escape(id)}"]`);
  if (!motionOK() || !star || !to || !star.offsetParent || !to.offsetParent) return;
  const a = star.getBoundingClientRect(), b = to.getBoundingClientRect();
  const c = to.cloneNode(true); c.className = 'bm bm-fly';
  Object.assign(c.style, { left: b.left + 'px', top: b.top + 'px', width: b.width + 'px', height: b.height + 'px' });
  document.body.append(c);
  const dx = a.left + a.width / 2 - (b.left + b.width / 2), dy = a.top + a.height / 2 - (b.top + b.height / 2);
  to.style.opacity = '0';
  c.animate([{ transform: `translate(${dx}px, ${dy}px) scale(.4)`, opacity: 0 }, { transform: `translate(${dx * .45}px, ${dy * .45 - 18}px) scale(1.1)`, opacity: 1, offset: .5 }, { transform: 'none', opacity: 1 }],
    { duration: 560, delay: 220, easing: 'cubic-bezier(.4,0,.3,1)', fill: 'backwards' })
    .finished.finally(() => { c.remove(); to.style.opacity = ''; to.animate([{ transform: 'scale(1.12)' }, { transform: 'none' }], { duration: 260, easing: 'ease-out' }); });
}

// ---------------------------------------------------------------------------
// 1.41: more small moments. Each plays once, when something happens, and follows Settings → Look → Animations.
// A tab going to sleep: two little z's float up from its icon.
const sleepWas = new Map();
function sleepZs() {
  const fresh = [];
  for (const t of S.tabs) { const a = !!t.asleep; if (a && sleepWas.get(t.id) === false && t.id !== S.activeId) fresh.push(t.id); }
  sleepWas.clear(); for (const t of S.tabs) sleepWas.set(t.id, !!t.asleep);
  if (!motionOK() || !fresh.length || fresh.length > 4) return;   // (many at once: a workspace or start-up, nothing to see)
  for (const id of fresh) {
    const row = document.querySelector(`#tablist [data-id="${CSS.escape(String(id))}"], #essentials [data-id="${CSS.escape(String(id))}"]`);
    const fav = row && (row.querySelector('.fav, img, .letter') || row);
    if (!fav || !fav.offsetParent) continue;
    const r = fav.getBoundingClientRect();
    for (let k = 0; k < 2; k++) {
      const z = document.createElement('i'); z.className = 'zz'; z.textContent = 'z';
      Object.assign(z.style, { left: r.right - 5 + 'px', top: r.top - 3 + 'px', fontSize: 8 + k * 3 + 'px' });
      document.body.append(z);
      z.animate([{ transform: 'translate(0, 0) scale(.5)', opacity: 0 }, { transform: `translate(${3 + k * 2}px, -5px) scale(1)`, opacity: .9, offset: .3 },
        { transform: `translate(${8 + k * 4}px, -17px) scale(1.1)`, opacity: 0 }], { duration: 1100, delay: k * 280, easing: 'ease-out', fill: 'backwards' })
        .finished.then(() => z.remove(), () => z.remove());
    }
  }
}
// A private window opening: a purple veil washes over and fades, and the Private badge pops in.
function privateIntro() {
  if (!motionOK()) return;
  const v = document.createElement('div'); v.className = 'priv-veil'; document.body.append(v);
  v.animate([{ opacity: 0 }, { opacity: 1, offset: .25 }, { opacity: 0 }], { duration: 950, easing: 'ease-out' }).finished.then(() => v.remove(), () => v.remove());
  const b = $('#tb-private');
  if (b) b.animate([{ transform: 'scale(.3)', opacity: 0 }, { transform: 'scale(1.15)', opacity: 1, offset: .6 }, { transform: 'none', opacity: 1 }], { duration: 480, delay: 260, easing: 'cubic-bezier(.3,1.4,.5,1)', fill: 'backwards' });
}
// A new extension's button drops into the toolbar with a little bounce. Not at start-up, when they all arrive at once.
const extSince = Date.now() + 5000;
function dropExtension(btn) {
  if (Date.now() < extSince || !motionOK()) return;
  requestAnimationFrame(() => {
    if (!btn.isConnected || btn.style.display === 'none') return;
    btn.animate([{ transform: 'translateY(-22px) scale(.6)', opacity: 0 }, { transform: 'translateY(2px) scale(1.08)', opacity: 1, offset: .6 }, { transform: 'translateY(-1px)', offset: .8 }, { transform: 'none', opacity: 1 }],
      { duration: 520, easing: 'cubic-bezier(.3,1.2,.5,1)' });
  });
}
// Address bar switches: the shield springs up when you turn it on for a site and droops when you
// turn it off, the moon swings in for force dark, and the block-downloads arrow shakes.
let togWas = null;
function toggleFlips() {
  const now = { tab: S.activeId, url: S.nav.url, shield: !!S.nav.shieldsOn, dark: !!S.nav.dark, nodl: !!S.nav.noDl };
  const w = togWas; togWas = now;
  if (!w || w.tab !== now.tab || w.url !== now.url || !motionOK()) return;
  if (w.shield !== now.shield) { flipIcon($('#btn-shield'), now.shield ? 'up' : 'down'); if (!S.uboId) flipIcon($('#a-shield'), now.shield ? 'up' : 'down'); }
  if (w.dark !== now.dark) flipIcon($('#a-dark'), now.dark ? 'moon' : 'sun');
  if (w.nodl !== now.nodl) flipIcon($('#a-nodl'), 'shake');
}
const FLIPS = {
  up: [{ transform: 'scale(.4) translateY(5px)', opacity: .2 }, { transform: 'scale(1.22)', opacity: 1, offset: .55 }, { transform: 'none', opacity: 1 }],
  down: [{ transform: 'none' }, { transform: 'rotate(-16deg) translateY(2px) scale(.9)', offset: .35 }, { transform: 'rotate(7deg)', offset: .7 }, { transform: 'none' }],
  moon: [{ transform: 'rotate(-130deg) scale(.4)', opacity: 0 }, { transform: 'rotate(12deg) scale(1.15)', opacity: 1, offset: .65 }, { transform: 'none', opacity: 1 }],
  sun: [{ transform: 'rotate(90deg) scale(.5)', opacity: 0 }, { transform: 'none', opacity: 1 }],
  shake: [{ transform: 'none' }, { transform: 'translateX(-3px) rotate(-8deg)', offset: .2 }, { transform: 'translateX(3px) rotate(8deg)', offset: .45 }, { transform: 'translateX(-2px)', offset: .7 }, { transform: 'none' }],
};
function flipIcon(btn, how) {
  const ic = btn && btn.offsetParent && btn.querySelector('svg');
  if (ic) ic.animate(FLIPS[how], { duration: how === 'shake' ? 380 : 480, easing: how === 'shake' || how === 'down' ? 'ease-out' : 'cubic-bezier(.3,1.3,.5,1)' });
}
// Saved passwords: showing one blinks the eye and the letters unscramble into place; opening a
// login slides its details down; a copy button turns into a tick for a moment.
function revealAnim(id, text) {
  if (!motionOK()) return;
  const row = document.querySelector(`#passwords-body [data-pw="${CSS.escape(id)}"]`); if (!row) return;
  const eye = row.querySelector('[data-act="reveal"] svg'), v = row.querySelector('.v.secret');
  if (eye) eye.animate([{ transform: 'none' }, { transform: 'scaleY(.1)', offset: .4 }, { transform: 'none' }], { duration: 300, easing: 'ease-in-out' });
  if (!v) return;
  if (text === undefined) { v.animate([{ opacity: 0, letterSpacing: '2px' }, { opacity: 1, letterSpacing: 'normal' }], { duration: 220, easing: 'ease-out' }); return; }
  const real = String(text), chars = 'abcdefghjkmnpqrstuvwxyz23456789#$%&*';
  let n = 0; const steps = 9;
  const tick = () => {
    if (!v.isConnected || revealed[id] !== text) return;
    n++;
    const done = Math.floor(real.length * n / steps);
    v.textContent = real.slice(0, done) + [...real.slice(done)].map(() => chars[Math.random() * chars.length | 0]).join('');
    if (n < steps) setTimeout(tick, 32); else v.textContent = real;
  };
  tick();
}
function openDetail(id) {
  const d = motionOK() && document.querySelector(`#passwords-body [data-pw="${CSS.escape(id)}"] .pw-detail`);
  if (d) d.animate([{ opacity: 0, transform: 'translateY(-6px)' }, { opacity: 1, transform: 'none' }], { duration: 200, easing: 'cubic-bezier(.2,.8,.3,1)' });
}
function copyTick(btn) {
  if (!motionOK() || !btn.isConnected) return;
  const was = btn.innerHTML;
  btn.innerHTML = icon('check', 14); btn.classList.add('ticked');
  btn.firstElementChild.animate([{ transform: 'scale(.3) rotate(-30deg)', opacity: 0 }, { transform: 'scale(1.2)', opacity: 1, offset: .6 }, { transform: 'none', opacity: 1 }], { duration: 360, easing: 'cubic-bezier(.3,1.4,.5,1)' });
  setTimeout(() => { if (btn.isConnected) { btn.innerHTML = was; btn.classList.remove('ticked'); } }, 1200);
}

// ---------------------------------------------------------------------------
// 1.42: the next batch. Same rules: each plays once, and Settings → Look → Animations turns them off.
// Opening Settings, Downloads, Passwords, Extensions or Volume: the panel slides in and its rows
// follow one after another; closing it slides the tab list back.
function slidePanel() {
  if (!motionOK()) return;
  const el = panel ? $(`#${panel}-panel`) : $('#main-panel');
  if (!el || !el.offsetParent) return;
  el.animate([{ opacity: 0, transform: `translateX(${panel ? 16 : -16}px)` }, { opacity: 1, transform: 'none' }], { duration: 220, easing: 'cubic-bezier(.2,.8,.3,1)' });
  if (!panel) return;
  requestAnimationFrame(() => {
    const rows = [...el.querySelectorAll('.panel-body > *, .panel-body .row')].filter(r => r.offsetParent && r.getBoundingClientRect().top < innerHeight).slice(0, 14);
    rows.forEach((r, n) => r.animate([{ opacity: 0, transform: 'translateY(6px)' }, { opacity: 1, transform: 'none' }], { duration: 240, delay: 40 + n * 18, easing: 'cubic-bezier(.2,.8,.3,1)', fill: 'backwards' }));
  });
}
// A page finishing loading: its icon pops in where the spinner was. Muting a tab: the speaker
// gives a little shake; unmuting it, the bars spring back.
const tabWas = new Map(), closedRecent = new Map();
function tabPops() {
  const now = new Map(S.tabs.map(t => [t.id, { load: !!t.loading && !t.asleep, mute: !!t.muted, url: t.url }]));
  // A reopened tab (Ctrl+Shift+T): it comes back with a new id but a recently closed address.
  const back = [];
  if (tabWas.size) {
    for (const [id, w] of tabWas) if (!now.has(id) && w.url) closedRecent.set(w.url, Date.now());
    for (const [id, n] of now) if (!tabWas.has(id) && n.url && Date.now() - (closedRecent.get(n.url) || 0) < 10 * 60e3) { back.push(id); closedRecent.delete(n.url); }
    if (closedRecent.size > 40) closedRecent.delete(closedRecent.keys().next().value);
  }
  const popped = [], muted = [];
  for (const [id, n] of now) { const w = tabWas.get(id); if (!w) continue; if (w.load && !n.load) popped.push(id); if (w.mute !== n.mute) muted.push([id, n.mute]); }
  tabWas.clear(); for (const [k, v] of now) tabWas.set(k, v);
  if (!motionOK()) return;
  const row = (id) => document.querySelector(`#tablist [data-id="${CSS.escape(String(id))}"], #essentials [data-id="${CSS.escape(String(id))}"]`);
  if (popped.length <= 3) for (const id of popped) {
    const r = row(id), f = r && r.querySelector('.fav img, img.fav, .fav, img, .letter');
    if (f && f.offsetParent) f.animate([{ transform: 'scale(.4)', opacity: .3 }, { transform: 'scale(1.18)', opacity: 1, offset: .6 }, { transform: 'none', opacity: 1 }], { duration: 360, easing: 'cubic-bezier(.3,1.4,.5,1)' });
  }
  if (back.length === 1) {   // the tab slides back into its old spot (the tabs below already glide down to make room)
    const r = row(back[0]);
    if (r && r.offsetParent) { r.getAnimations().forEach(a => a.cancel()); r.animate([{ opacity: 0, transform: 'translateX(-40px) scale(.96)' }, { opacity: 1, transform: 'translateX(3px)', offset: .7 }, { opacity: 1, transform: 'none' }], { duration: 380, delay: 40, easing: 'cubic-bezier(.2,.8,.3,1)', fill: 'backwards' }); }
  }
  for (const [id, m] of muted) {
    const r = row(id), b = r && r.querySelector('.audio'), a = b && b.firstElementChild;
    if (a && b.offsetParent) a.animate(m ? FLIPS.shake : FLIPS.up, { duration: m ? 380 : 420, easing: m ? 'ease-out' : 'cubic-bezier(.3,1.3,.5,1)' });
  }
}
// Closing a folder: note where its row is, so its tabs can tuck up into it (see syncKeyed).
const foldTo = new Map();
let foldWas = new Map();   // each folder's folded state at the last render (folder open/close animations)
function markFolding(list) {
  foldTo.clear();
  if (!motionOK()) return;
  for (const f of S.folders || []) {
    if (!f.collapsed || foldWas.get(f.id) !== false) continue;
    const head = list.querySelector(`[data-id="${CSS.escape('f:' + f.id)}"]`); if (!head) continue;
    const top = head.getBoundingClientRect().top;
    for (const el of list.querySelectorAll(`.tab[data-f="${CSS.escape(f.id)}"]`)) if (el.dataset.id !== String(S.activeId)) foldTo.set(el.dataset.id, top);
  }
}
// Removing downloads: the rows slide off to the right (one after another for Clear list), then go.
function slideAway(rows, done) {
  rows = rows.filter(r => r && r.offsetParent);
  if (!motionOK() || !rows.length) return done();
  rows.slice(0, 12).forEach((r, n) => r.animate([{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'translateX(48px)' }], { duration: 200, delay: n * 30, easing: 'cubic-bezier(.5,0,.75,0)', fill: 'forwards' }));
  setTimeout(done, 200 + Math.min(rows.length - 1, 11) * 30);
}
// Picking a colour or a wallpaper in Settings: the one you chose pops, with a ring around it.
let swPick = null;
document.addEventListener('click', (e) => {
  const b = e.target.closest && e.target.closest('[data-set="accent"][data-val], [data-wp]');
  if (b) swPick = { sel: b.dataset.wp !== undefined ? `[data-wp="${CSS.escape(b.dataset.wp)}"]` : `[data-set="accent"][data-val="${CSS.escape(b.dataset.val)}"]`, at: Date.now() };
}, true);
function pickPop() {
  if (!swPick || Date.now() - swPick.at > 2000 || !motionOK()) return;
  const b = document.querySelector(`#settings-panel ${swPick.sel}`);
  if (!b || !b.classList.contains('on')) return;
  swPick = null;
  b.animate([{ transform: 'scale(.8)', boxShadow: '0 0 0 0 color-mix(in srgb, currentColor 60%, transparent)' }, { transform: 'scale(1.12)', offset: .5 }, { transform: 'none', boxShadow: '0 0 0 8px transparent' }], { duration: 460, easing: 'cubic-bezier(.3,1.3,.5,1)' });
}

// ---------------------------------------------------------------------------
// 1.42, second batch.
// The command bar: moving through results with the arrow keys glides the highlight from row to row.
function glideSel(old, sel) {
  if (!motionOK()) return;
  const box = $('#p-results'); if (!box || !box.contains(sel)) return;
  const pill = document.createElement('div'); pill.className = 'pr-pill';
  Object.assign(pill.style, { left: sel.offsetLeft + 'px', top: sel.offsetTop + 'px', width: sel.offsetWidth + 'px', height: sel.offsetHeight + 'px' });
  box.prepend(pill); sel.classList.add('gliding');
  pill.animate([{ transform: `translateY(${old.offsetTop - sel.offsetTop}px)` }, { transform: 'none' }], { duration: 150, easing: 'cubic-bezier(.3,1.1,.4,1)' })
    .finished.finally(() => { pill.remove(); sel.classList.remove('gliding'); });
}
// The new tab button: the plus gives a quarter turn when you press it.
$('#btn-newtab').addEventListener('click', () => {
  const sv = motionOK() && $('#btn-newtab svg');
  if (sv) sv.animate([{ transform: 'none' }, { transform: 'rotate(90deg) scale(1.15)', offset: .6 }, { transform: 'rotate(90deg)' }], { duration: 300, easing: 'cubic-bezier(.3,1.3,.5,1)' });
}, true);

// ---------------------------------------------------------------------------
// 1.45: Tidied tabs. Auto tidy (Settings → Tabs & memory) moves tabs you haven't opened for a
// day here, under the tab list, folded away. Click one to bring it back (with its history),
// or bring them all back; × forgets one. Main keeps the list (tidied.json).
let TD = { items: [], hours: 24, on: true }, tdCount = null;
let tdOpen = (() => { try { return localStorage.getItem('drift-tidied-open') === '1'; } catch { return false; } })();
function ago(t) {
  const m = Math.max(1, Math.round((Date.now() - t) / 60000));
  if (m < 60) return m + ' min';
  const h = Math.round(m / 60); if (h < 24) return h + ' hr';
  const d = Math.round(h / 24); if (d < 14) return d + (d === 1 ? ' day' : ' days');
  const w = Math.round(d / 7); return w + ' wk';
}
function renderTidied(animateNew) {
  const box = $('#tidied'), items = TD.items || [];
  box.hidden = !items.length;
  box.classList.toggle('open', tdOpen);
  if (!items.length) { box.__h = ''; tdCount = 0; return; }
  setHTML(box, `<button class="td-head" data-td="toggle" title="${tdOpen ? 'Fold away' : 'Show tabs you haven\u2019t opened in a while'}"><span class="fchev">${icon('chev', 10)}</span><span class="td-ic">${icon('tidy', 14)}</span><span class="td-name">Tidied tabs</span><span class="td-count">${items.length}</span></button>
    <div class="td-body">
      <div class="td-acts"><button data-td="all">Bring all back</button><button data-td="clear">Clear</button></div>
      ${items.map(x => `<div class="td-row" data-tid="${esc(x.id)}" title="${esc(x.title || x.url)}\nLast opened ${esc(ago(x.used || x.at))} ago · click to bring it back">${favHTML({ url: x.url, favicon: x.favicon }, 14)}<span class="title">${esc(x.title || hostOf(x.url) || x.url)}</span><span class="td-age">${esc(ago(x.used || x.at))}</span><button class="td-x" data-td="forget" title="Forget this tab">${icon('x', 9)}</button></div>`).join('')}
    </div>`);
  // New arrivals: the count gives a small pop, like a tab tucked into a box.
  const grew = tdCount !== null && items.length > tdCount;
  tdCount = items.length;
  if (grew && animateNew && motionOK()) {
    const c = box.querySelector('.td-count'), ic = box.querySelector('.td-ic');
    if (c) c.animate([{ transform: 'scale(.6)' }, { transform: 'scale(1.3)', offset: .55 }, { transform: 'none' }], { duration: 420, easing: 'cubic-bezier(.3,1.4,.5,1)' });
    if (ic) ic.animate([{ transform: 'none' }, { transform: 'translateY(2px) scaleY(.85)', offset: .4 }, { transform: 'none' }], { duration: 380, easing: 'ease-out' });
  }
}
window.drift.on('tidied', (d) => { TD = d && Array.isArray(d.items) ? d : { items: [] }; renderTidied(true); });
$('#tidied').addEventListener('click', (e) => {
  const box = $('#tidied');
  const b = e.target.closest('[data-td]'), row = e.target.closest('[data-tid]');
  const act = b && b.dataset.td;
  if (act === 'toggle') {
    tdOpen = !tdOpen; try { localStorage.setItem('drift-tidied-open', tdOpen ? '1' : '0'); } catch {}
    renderTidied();
    const body = box.querySelector('.td-body');
    if (tdOpen && body && motionOK()) {
      const h = body.scrollHeight;
      body.animate([{ height: '0px', opacity: 0 }, { height: h + 'px', opacity: 1 }], { duration: 260, easing: 'cubic-bezier(.2,.8,.3,1)' });
      [...body.querySelectorAll('.td-row')].slice(0, 10).forEach((el, n) => el.animate([{ opacity: 0, transform: 'translateY(6px)' }, { opacity: 1, transform: 'none' }], { duration: 220, delay: 40 + n * 22, easing: 'cubic-bezier(.2,.8,.3,1)', fill: 'backwards' }));
    }
    return;
  }
  if (act === 'all') { send('tidy-restore', (TD.items || []).map(x => x.id), false); return; }
  if (act === 'clear') {
    if (!b.classList.contains('armed')) { b.classList.add('armed'); b.textContent = 'Click again'; setTimeout(() => { if (b.isConnected) { b.classList.remove('armed'); b.textContent = 'Clear'; } }, 3000); return; }
    send('tidy-forget', 'all'); return;
  }
  if (!row) return;
  const id = row.dataset.tid;
  const done = () => send(act === 'forget' ? 'tidy-forget' : 'tidy-restore', [id], true);
  // The row slides out: up toward the tab list when it comes back, to the side when forgotten.
  if (!motionOK()) return done();
  row.style.pointerEvents = 'none';
  row.animate(act === 'forget' ? [{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'translateX(30px)' }] : [{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'translateY(-14px) scale(.97)' }],
    { duration: 180, easing: 'cubic-bezier(.5,0,.75,0)', fill: 'forwards' }).finished.then(done, done);
});
