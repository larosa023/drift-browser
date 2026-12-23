// Element zapper: runs inside a page (in its own isolated world) when you choose
// "Hide an element…". Hover highlights what's under the pointer, the mouse wheel picks a
// bigger (up) or smaller (down) area, click hides it. Undo / Done in the little bar; Esc ends.
// Resolves with the CSS selectors of what you hid, for Drift to keep hiding on this site.
// A selector that finds this element again on the next visit: ids and readable class names
// (not generated-looking ones), with positions only where needed.
function selectorFor(el) {
  const okName = (s) => /^[a-zA-Z_-][\w-]{1,50}$/.test(s) && !/\d{4,}|[a-f0-9]{8,}|^(css|sc|jsx|emotion)-/i.test(s);
  const parts = [];
  for (let e = el; e && e.nodeType === 1 && e !== document.documentElement; e = e.parentElement) {
    if (e.id && okName(e.id)) { parts.unshift('#' + CSS.escape(e.id)); break; }
    let p = e.tagName.toLowerCase();
    const cls = [...e.classList].filter(okName).slice(0, 3);
    if (cls.length) p += '.' + cls.map(c => CSS.escape(c)).join('.');
    const par = e.parentElement;
    if (par && [...par.children].filter(x => x !== e && x.matches(p)).length) p += `:nth-of-type(${[...par.children].filter(x => x.tagName === e.tagName).indexOf(e) + 1})`;
    parts.unshift(p);
    const s = parts.join(' > ');
    try { if (document.querySelectorAll(s).length === 1 && parts.length >= 2) break; } catch {}
    if (parts.length >= 7 || e === document.body) break;
  }
  return parts.join(' > ');
}

function zapper(start) {
  if (window.__driftZap) { window.__driftZap.finish(); return Promise.resolve(null); }
  return new Promise((resolve) => {
    const host = document.createElement('drift-zapper');
    host.style.cssText = 'all:initial;position:fixed;inset:0;z-index:2147483647;pointer-events:none;';
    const root = host.attachShadow({ mode: 'closed' });
    root.innerHTML = `<style>
      .box { position: fixed; pointer-events: none; border: 2px solid #ff5a5a; background: rgba(255,90,90,.18); border-radius: 3px; transition: all .06s linear; display: none; }
      .tag { position: fixed; pointer-events: none; font: 600 11px/1.6 "Segoe UI", system-ui, sans-serif; color: #fff; background: #ff5a5a; padding: 0 6px; border-radius: 4px; white-space: nowrap; max-width: 60vw; overflow: hidden; text-overflow: ellipsis; display: none; }
      .bar { position: fixed; left: 50%; bottom: 18px; transform: translateX(-50%); pointer-events: auto; display: flex; align-items: center; gap: 8px; padding: 8px 8px 8px 14px; border-radius: 12px; background: #1d1d22; color: #ececf1; font: 13px/1.3 "Segoe UI", system-ui, sans-serif; box-shadow: 0 8px 30px rgba(0,0,0,.45), 0 0 0 1px rgba(255,255,255,.08); user-select: none; }
      .bar span, .bar b { white-space: nowrap; }
      .bar small { color: #9a9aa5; font-size: 12px; }
      .bar b { color: #ff7b7b; }
      button { font: inherit; font-size: 12.5px; border: 0; border-radius: 8px; padding: 5px 12px; cursor: pointer; background: rgba(255,255,255,.08); color: inherit; }
      button:hover { background: rgba(255,255,255,.14); }
      button.done { background: #ff5a5a; color: #fff; font-weight: 600; }
      button:disabled { opacity: .4; cursor: default; }
    </style>
    <div class="box"></div><div class="tag"></div>
    <div class="bar"><span>Click what to hide <small>· scroll for a bigger or smaller area · Esc when done</small></span><b class="n"></b><button class="undo" disabled>Undo</button><button class="done">Done</button></div>`;
    document.documentElement.appendChild(host);
    const box = root.querySelector('.box'), tag = root.querySelector('.tag'), bar = root.querySelector('.bar');
    const undoBtn = root.querySelector('.undo'), count = root.querySelector('.n');
    const hidden = [];   // { el, prev, sel }
    let target = null, chain = [], level = 0;

    const usable = (el) => el && el.nodeType === 1 && el !== host && el !== document.documentElement && el !== document.body;
    function pickAt(x, y) {
      host.style.display = 'none';
      let el = document.elementFromPoint(x, y);
      host.style.display = '';
      if (!usable(el)) return;
      chain = [];
      for (let e = el; usable(e); e = e.parentElement) chain.push(e);
      level = 0; show(chain[0]);
    }
    function show(el) {
      target = el;
      if (!el) { box.style.display = tag.style.display = 'none'; return; }
      const r = el.getBoundingClientRect();
      Object.assign(box.style, { display: 'block', left: r.left - 2 + 'px', top: r.top - 2 + 'px', width: r.width + 4 + 'px', height: r.height + 4 + 'px' });
      const name = el.tagName.toLowerCase() + (el.id ? '#' + el.id : '') + ([...el.classList].slice(0, 2).map(c => '.' + c).join(''));
      tag.textContent = `${name}  ${Math.round(r.width)}×${Math.round(r.height)}`;
      Object.assign(tag.style, { display: 'block', left: Math.max(4, r.left) + 'px', top: (r.top > 24 ? r.top - 22 : r.bottom + 4) + 'px' });
    }
    function zap() {
      if (!target) return;
      const sel = selectorFor(target);
      hidden.push({ el: target, prev: target.style.getPropertyValue('display'), prio: target.style.getPropertyPriority('display'), sel });
      target.style.setProperty('display', 'none', 'important');
      undoBtn.disabled = false; count.textContent = hidden.length + ' hidden';
      show(null);
    }
    function undo() {
      const h = hidden.pop(); if (!h) return;
      if (h.prev) h.el.style.setProperty('display', h.prev, h.prio); else h.el.style.removeProperty('display');
      undoBtn.disabled = !hidden.length; count.textContent = hidden.length ? hidden.length + ' hidden' : '';
    }
    // The bar lives in a closed shadow root, which the page's events can't see into, so whether
    // the pointer is on the bar (or one of its buttons) goes by position.
    const over = (el, e) => { if (typeof e.clientX !== 'number') return false; const r = el.getBoundingClientRect(); return e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom; };
    const inBar = (e) => over(bar, e);
    const stop = (e) => { if (inBar(e)) return; e.preventDefault(); e.stopImmediatePropagation(); };
    const onMove = (e) => { if (inBar(e)) { show(null); return; } pickAt(e.clientX, e.clientY); };
    const onClick = (e) => {
      if (inBar(e)) {
        e.preventDefault(); e.stopImmediatePropagation();
        if (over(undoBtn, e) && !undoBtn.disabled) undo(); else if (over(root.querySelector('.done'), e)) finish();
        return;
      }
      stop(e); zap();
    };
    const onWheel = (e) => {
      if (inBar(e) || !chain.length) return;
      e.preventDefault(); e.stopImmediatePropagation();
      level = Math.max(0, Math.min(chain.length - 1, level + (e.deltaY < 0 ? 1 : -1)));
      show(chain[level]);
    };
    const onKey = (e) => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); finish(); }
      else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); e.stopImmediatePropagation(); undo(); }
    };
    const evs = [['mousemove', onMove], ['click', onClick], ['mousedown', stop], ['mouseup', stop], ['pointerdown', stop], ['pointerup', stop], ['auxclick', stop], ['contextmenu', stop], ['wheel', onWheel], ['keydown', onKey]];
    for (const [t, f] of evs) window.addEventListener(t, f, { capture: true, passive: false });
    const onScroll = () => { if (target) show(target); };
    window.addEventListener('scroll', onScroll, true);
    function finish() {
      for (const [t, f] of evs) window.removeEventListener(t, f, { capture: true });
      window.removeEventListener('scroll', onScroll, true);
      host.remove(); delete window.__driftZap;
      resolve(hidden.map(h => h.sel).filter(Boolean));
    }
    window.__driftZap = { finish };
    if (start && typeof start.x === 'number') pickAt(start.x, start.y);
  });
}
// "Hide this item" (right-click): hides what's under the pointer straight away, Safari style. It
// picks the box the item sits in (an ad's image usually has a wrapper or two the same size) and
// fades it out. Resolves with { sel } to keep hiding on this site, or { big: true } when that
// would be most of the page.
function hideNow(at, measure, still) {
  const vw = innerWidth, vh = innerHeight;
  const usable = (el) => el && el.nodeType === 1 && el !== document.documentElement && el !== document.body;
  let el = at ? document.elementFromPoint(at.x, at.y) : null;
  if (!usable(el)) return Promise.resolve(null);
  // An inline box (a link around an image) reports only its line; measure what it holds too.
  const box = (e) => {
    let r = e.getBoundingClientRect(), x0 = r.left, y0 = r.top, x1 = r.right, y1 = r.bottom;
    if (getComputedStyle(e).display === 'inline') { const g = document.createRange(); g.selectNodeContents(e); const c = g.getBoundingClientRect(); if (c.width && c.height) { x0 = Math.min(x0, c.left); y0 = Math.min(y0, c.top); x1 = Math.max(x1, c.right); y1 = Math.max(y1, c.bottom); } }
    return { left: x0, top: y0, width: x1 - x0, height: y1 - y0 };
  };
  const area = (e) => { const r = box(e); return Math.max(1, r.width * r.height); };
  // Up through wrappers that are barely bigger than what's inside them (link > picture > img).
  for (let p = el.parentElement; usable(p) && area(p) <= area(el) * 1.6 && p.children.length <= 3; p = p.parentElement) el = p;
  const r = box(el);
  if (r.width * r.height > vw * vh * 0.6 || (r.width > vw * 0.95 && r.height > vh * 0.6)) return Promise.resolve({ big: true });
  const sel = selectorFor(el);
  if (!sel) return Promise.resolve(null);
  const store = window.__driftHidden || (window.__driftHidden = {});
  store[sel] = { el, prev: el.style.getPropertyValue('display'), prio: el.style.getPropertyPriority('display') };
  // Measure only: Drift takes a picture of this spot and then turns it to dust (see dust below).
  if (measure) {
    const x0 = Math.max(0, r.left), y0 = Math.max(0, r.top), x1 = Math.min(vw, r.left + r.width), y1 = Math.min(vh, r.top + r.height);   // the part on screen
    window.__driftPending = { el, sel };
    return Promise.resolve({ sel, rect: x1 - x0 >= 4 && y1 - y0 >= 4 ? { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } : null });
  }
  const done = () => { el.style.setProperty('display', 'none', 'important'); return { sel }; };
  if (still || !el.animate) return Promise.resolve(done());
  el.style.setProperty('transform-origin', 'center');
  const a = el.animate([{ opacity: 1, transform: 'scale(1)', filter: 'blur(0)' }, { opacity: 0, transform: 'scale(.86)', filter: 'blur(6px)' }],
    { duration: 260, easing: 'cubic-bezier(.4,0,1,1)', fill: 'forwards' });
  return a.finished.then(() => { const out = done(); a.cancel(); el.style.removeProperty('transform-origin'); return out; }, done);
}
// Safari-style: the item crumbles into dust that drifts up and away, left to right. src is a
// picture of the item Drift just took; the item itself is hidden at once.
function dust(src, rect) {
  const p = window.__driftPending; window.__driftPending = null;
  if (!p || !p.el) return Promise.resolve(false);
  p.el.style.setProperty('display', 'none', 'important');
  const img = new Image(); img.src = src;
  return img.decode().then(() => {
    const w = Math.max(1, Math.round(rect.w)), h = Math.max(1, Math.round(rect.h));
    const src2 = document.createElement('canvas'); src2.width = w; src2.height = h;
    const sx = src2.getContext('2d', { willReadFrequently: true }); sx.drawImage(img, 0, 0, w, h);
    const px = sx.getImageData(0, 0, w, h).data;
    const step = Math.max(3, Math.ceil(Math.sqrt(w * h / 2600)));
    const P = [];
    for (let y = 0; y < h; y += step) for (let x = 0; x < w; x += step) {
      const i = (y * w + x) * 4; if (px[i + 3] < 20) continue;
      P.push({ x, y, c: `rgb(${px[i]},${px[i + 1]},${px[i + 2]})`, vx: 25 + Math.random() * 70, vy: -(15 + Math.random() * 60), d: (x / w) * 380 + Math.random() * 160 });
    }
    const pad = 90, dpr = devicePixelRatio || 1, cv = document.createElement('canvas');
    cv.width = (w + pad * 2) * dpr; cv.height = (h + pad * 2) * dpr;
    cv.style.cssText = `position:fixed;left:${rect.x - pad}px;top:${rect.y - pad}px;width:${w + pad * 2}px;height:${h + pad * 2}px;pointer-events:none;z-index:2147483647`;
    document.documentElement.append(cv);
    const g = cv.getContext('2d'); g.scale(dpr, dpr);
    const t0 = performance.now(), life = 520;
    return new Promise((done) => {
      const frame = (now) => {
        const t = now - t0; g.clearRect(0, 0, w + pad * 2, h + pad * 2);
        let alive = false;
        for (const q of P) {
          const k = (t - q.d) / life;
          if (k >= 1) continue;
          alive = true;
          const e = Math.max(0, k), s = e * life / 1000;
          g.globalAlpha = 1 - e * e;
          g.fillStyle = q.c;
          g.fillRect(pad + q.x + q.vx * s, pad + q.y + q.vy * s - 30 * s * s, step * (1 - e * .6), step * (1 - e * .6));
        }
        if (alive && t < 1400) requestAnimationFrame(frame); else { cv.remove(); done(true); }
      };
      requestAnimationFrame(frame);
    });
  }).catch(() => true);
}
// Undo of the above while the page is still open: brings the items back with a fade.
function unhide(sels) {
  const store = window.__driftHidden || {};
  let all = true;
  for (const sel of sels) {
    const h = store[sel];
    if (!h || !h.el.isConnected) { all = false; continue; }
    if (h.prev) h.el.style.setProperty('display', h.prev, h.prio); else h.el.style.removeProperty('display');
    if (h.el.animate) h.el.animate([{ opacity: 0, transform: 'scale(.94)' }, { opacity: 1, transform: 'scale(1)' }], { duration: 200, easing: 'ease-out' });
    delete store[sel];
  }
  return all;
}
module.exports = (start) => `(() => { ${selectorFor.toString()}; return (${zapper.toString()})(${JSON.stringify(start || null)}); })()`;
module.exports.hideNow = (at) => `(() => { ${selectorFor.toString()}; return (${hideNow.toString()})(${JSON.stringify(at || null)}); })()`;
module.exports.hideMeasure = (at) => `(() => { ${selectorFor.toString()}; return (${hideNow.toString()})(${JSON.stringify(at || null)}, true); })()`;
module.exports.hideStill = (at) => `(() => { ${selectorFor.toString()}; return (${hideNow.toString()})(${JSON.stringify(at || null)}, false, true); })()`;
module.exports.dust = (src, rect) => `(${dust.toString()})(${JSON.stringify(src)}, ${JSON.stringify(rect)})`;
module.exports.unhide = (sels) => `(${unhide.toString()})(${JSON.stringify(sels || [])})`;
