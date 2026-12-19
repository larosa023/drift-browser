// Drift on Isle (github.com/larosa023/Isle), the Dynamic Island for Windows, while it's running:
// each download shows live on the island (progress, speed, time left, Pause / Resume / Cancel),
// then "Downloaded" with Open and Show in folder. Everything stays on this PC (127.0.0.1); button
// presses come back through a tiny listener on a random local port. Private windows are skipped.
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { app, shell } = require('electron');

const SECRET = crypto.randomBytes(16).toString('hex');
const actions = new Map();          // key -> function, for buttons
let cbPort = 0;
let connected = false;
let enabled = () => true;
let showDrift = () => {};
let portCache = { at: 0, port: 47820 };
const icons = new Map();            // extension -> data: URL of its Windows file icon

// Isle's API port, from Isle's own settings (47820 unless changed).
function islePort() {
  if (Date.now() - portCache.at < 30000) return portCache.port;
  let port = 47820;
  try {
    const j = JSON.parse(fs.readFileSync(path.join(process.env.APPDATA || '', 'Isle', 'settings.json'), 'utf8'));
    for (const [k, v] of Object.entries(j)) if (k.toLowerCase() === 'apiport' && v > 1024 && v < 65536) port = v;
  } catch {}
  portCache = { at: Date.now(), port };
  return port;
}

function send(method, p, body) {
  return new Promise((resolve) => {
    const data = body ? Buffer.from(JSON.stringify(body)) : null;
    const req = http.request({
      host: '127.0.0.1', port: islePort(), path: p, method, timeout: 2500,
      headers: data ? { 'content-type': 'application/json', 'content-length': data.length } : {},
    }, (res) => { res.resume(); resolve(res.statusCode >= 200 && res.statusCode < 300); });
    req.on('error', () => resolve(false));
    req.on('timeout', () => { req.destroy(); resolve(false); });
    if (data) req.write(data);
    req.end();
  });
}

async function probe() {
  connected = await send('GET', '/v1/status');
}

function callback(key, fn) {
  if (!cbPort) return undefined;
  actions.set(key, fn);
  if (actions.size > 300) actions.delete(actions.keys().next().value);
  return `http://127.0.0.1:${cbPort}/isle/${SECRET}/${encodeURIComponent(key)}`;
}

function listen() {
  const server = http.createServer((req, res) => {
    // Only POSTs without a browser Origin, i.e. from Isle itself, with this run's secret.
    const prefix = `/isle/${SECRET}/`;
    const ok = req.method === 'POST' && !req.headers.origin && req.url.startsWith(prefix);
    const fn = ok ? actions.get(decodeURIComponent(req.url.slice(prefix.length))) : null;
    res.writeHead(fn ? 204 : 404, { connection: 'close' });
    res.end();
    req.resume();
    if (fn) setImmediate(() => { try { fn(); } catch (e) { console.log('[isle] action failed', e && e.message); } });
  });
  server.on('error', () => { cbPort = 0; });
  server.listen(0, '127.0.0.1', () => { cbPort = server.address().port; });
  server.unref();
}

/** Call once when Drift starts. `isEnabled()` reads Drift's setting; `show()` brings Drift forward. */
function start(isEnabled, show) {
  enabled = isEnabled;
  showDrift = show;
  listen();
  probe();
  setInterval(probe, 15000).unref();
}

async function iconFor(file) {
  const ext = path.extname(file).toLowerCase() || '.bin';
  if (icons.has(ext)) return icons.get(ext);
  let url;
  try {
    const img = await app.getFileIcon(file, { size: 'normal' });
    if (!img.isEmpty()) url = img.toDataURL();
  } catch {}
  // Programs each have their own icon: only cache the ones that are the same for every file.
  if (url && !/^\.(exe|lnk|ico|url)$/.test(ext)) icons.set(ext, url);
  return url;
}

function size(b) {
  const u = ['B', 'KB', 'MB', 'GB', 'TB'];
  let v = b, i = 0;
  while (v >= 1024 && i < u.length - 1) { v /= 1024; i++; }
  return i === 0 ? `${b} B` : `${v >= 100 ? v.toFixed(0) : v.toFixed(1)} ${u[i]}`;
}

function left(secs) {
  const s = Math.max(0, Math.round(secs));
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.round(s / 60)}m`;
  return `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m`;
}

/**
 * Follows one download (Drift's own record `d` and Electron's DownloadItem) on the island.
 * Call when the download is registered.
 */
function track(d, item) {
  if (d.private) return;
  const id = 'dl-' + crypto.createHash('sha1').update(String(d.id)).digest('hex').slice(0, 12);
  let last = 0, image, posted = false;
  iconFor(d.path).then((u) => { image = u; });

  const progressCard = () => {
    const paused = (() => { try { return item.isPaused(); } catch { return false; } })();
    const total = d.total || 0, got = d.received || 0;
    const p = total > 0 ? Math.min(1, got / total) : undefined;
    const pct = p != null ? `${Math.floor(p * 100)}%` : '';
    const eta = !paused && d.speed > 0 && total > got ? (total - got) / d.speed : null;
    return {
      app: 'Drift', id, title: d.name,
      subtitle: paused ? `Paused \u00B7 ${total ? `${size(got)} of ${size(total)}` : size(got)}`
        : `${total ? `${size(got)} of ${size(total)}` : size(got)}${d.speed ? ` \u00B7 ${size(d.speed)}/s` : ''}`,
      glyph: 'download', image, live: !paused, priority: 65, ttl: 120,
      progress: p, progressLeft: p != null ? size(got) : undefined, progressRight: p != null ? size(total) : undefined,
      trailing: paused ? 'Paused' : eta != null ? left(eta) : pct, badge: pct,
      file: d.path,   // tells Isle this file is covered (so it doesn't show it again from the Downloads folder)
      peek: !posted,
      openCallback: callback(`${id}:show`, showDrift),
      actions: [
        paused
          ? { label: 'Resume', glyph: 'E768', callback: callback(`${id}:resume`, () => { try { item.resume(); } catch {} update(true); }), primary: true }
          : { label: 'Pause', glyph: 'E769', callback: callback(`${id}:pause`, () => { try { item.pause(); } catch {} update(true); }), primary: true },
        { label: 'Cancel', glyph: 'close', callback: callback(`${id}:cancel`, () => { try { item.cancel(); } catch {} }), dismiss: true },
      ],
    };
  };

  const update = (force) => {
    if (!enabled() || !connected) return;
    const now = Date.now();
    if (!force && now - last < 1000) return;
    last = now;
    send('POST', '/v1/activities', progressCard()).then((ok) => { posted = posted || ok; if (!ok) connected = false; });
  };

  item.on('updated', () => update(false));
  item.once('done', (_e, state) => {
    if (!enabled() || !connected) return;
    if (state === 'completed') {
      const open = () => shell.openPath(d.path);
      send('POST', '/v1/activities', {
        app: 'Drift', id, title: d.name, subtitle: `Downloaded \u00B7 ${size(d.received || d.total || 0)}`,
        glyph: 'check', image, accent: '#30D158', priority: 82, ttl: 12, peek: true, live: false, file: d.path,
        openCallback: callback(`${id}:open`, open),
        actions: [
          { label: 'Open', glyph: 'open', callback: callback(`${id}:open`, open), primary: true, dismiss: true },
          { label: 'Show in folder', glyph: 'folder', callback: callback(`${id}:folder`, () => shell.showItemInFolder(d.path)), dismiss: true },
        ],
      });
    } else if (state === 'interrupted') {
      send('POST', '/v1/activities', {
        app: 'Drift', id, title: d.name, subtitle: 'Download failed', glyph: 'warning', image,
        accent: '#FF9F0A', priority: 80, ttl: 10, peek: true, live: false,
        openCallback: callback(`${id}:show`, showDrift),
      });
    } else {
      send('DELETE', `/v1/activities/Drift/${id}`);
    }
  });
  update(true);
}

module.exports = { start, track };
