// Runs at document start in every web page, in Drift's own isolated script world: the page's
// built-in functions are never changed here. (Anti-bot checks, like Twitch's and Google
// sign-in's, treat changed built-ins as a bot: Twitch then refuses to let you follow a
// channel.) Per-tab volume hooks a page only on tabs whose volume you change (audio-hook.js),
// and WebGPU is turned off in the engine instead (see main.js).

// Only for web pages: extension pages (some run without context isolation) and Drift's
// own pages are left alone.
const IS_WEB_PAGE = process.contextIsolated && /^(https?|file):$/.test(location.protocol);

// ---------------------------------------------------------------------------
// Passwords: offer saved logins on sign-in forms, and offer to save new ones.
// Runs in the isolated world, so the page's own scripts can't call into it.
// Saved passwords are only handed over after the user clicks one, and the main
// process checks the requesting frame's real address before returning anything.
// ---------------------------------------------------------------------------
const { ipcRenderer } = require('electron');

if (IS_WEB_PAGE && /^https?:$/.test(location.protocol)) {
  let accounts = null;        // [{ id, username }] for this site, fetched once
  let picker = null;
  const seen = new WeakSet();

  const visible = (el) => {
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== 'hidden';
  };
  const textInputs = 'input:not([type]), input[type=text], input[type=email], input[type=tel]';

  function userFieldFor(pw) {
    const scope = pw.form || document;
    const all = [...scope.querySelectorAll(`${textInputs}, input[type=password]`)];
    const i = all.indexOf(pw);
    for (let j = i - 1; j >= 0; j--) if (all[j].type !== 'password' && visible(all[j])) return all[j];
    const byName = scope.querySelector('input[autocomplete=username], input[name*=user i], input[name*=email i], input[id*=user i], input[id*=email i]');
    return byName && byName.type !== 'password' ? byName : null;
  }
  function passwordFieldFor(user) {
    const scope = user.form || document;
    return [...scope.querySelectorAll('input[type=password]')].find(visible) || null;
  }

  function setValue(el, v) {
    if (!el) return;
    el.focus();
    el.value = v;  // isolated world → native setter, so framework value trackers see the change
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    // A short green glow shows what Drift filled in.
    try { if (el.animate) el.animate([{ boxShadow: '0 0 0 3px rgba(48,164,108,.6)', backgroundColor: 'rgba(48,164,108,.12)' }, { boxShadow: '0 0 0 3px rgba(48,164,108,0)', backgroundColor: 'rgba(48,164,108,0)' }], { duration: 900, easing: 'ease-out' }); } catch {}
  }

  function closePicker() { if (picker) { picker.remove(); picker = null; } }

  // A field for a new password (signing up, or the new one when changing it).
  function isNewPassword(el) {
    if (!el || el.type !== 'password') return false;
    const ac = (el.getAttribute('autocomplete') || '').toLowerCase();
    if (ac.includes('current-password')) return false;
    if (ac.includes('new-password')) return true;
    const pws = [...(el.form || document).querySelectorAll('input[type=password]')].filter(visible);
    if (pws.length === 2) return true;                       // password + confirm
    if (pws.length === 3) return pws.indexOf(el) > 0;        // current, new, confirm
    return /new|confirm|signup|sign-up|register|create/i.test(`${el.name} ${el.id}`) || /sign.?up|register|join|create.?account/i.test(location.pathname);
  }
  // 20 characters of letters, digits and a few symbols most sites accept, with at least one of each.
  function strongPassword() {
    const sets = ['abcdefghijkmnopqrstuvwxyz', 'ABCDEFGHJKLMNPQRSTUVWXYZ', '23456789', '-_!@#$%*'];
    const all = sets.join(''), n = 20, rnd = new Uint32Array(n + 8);
    for (;;) {
      crypto.getRandomValues(rnd);
      const pw = [...rnd.slice(0, n)].map(x => all[x % all.length]).join('');
      if (sets.every(set => [...pw].some(c => set.includes(c)))) return pw;
    }
  }
  let suggested = '';

  function showPicker(anchor) {
    closePicker();
    const offerNew = isNewPassword(anchor) && !anchor.value;
    if ((!accounts || !accounts.length) && !offerNew) return;
    const r = anchor.getBoundingClientRect();
    const host = document.createElement('div');
    host.style.cssText = `position:fixed;z-index:2147483647;left:${Math.round(r.left)}px;top:${Math.round(r.bottom + 4)}px;`;
    const root = host.attachShadow({ mode: 'closed' });
    root.innerHTML = `<style>
      .box{font:13px/1.3 "Segoe UI",system-ui,sans-serif;min-width:${Math.max(220, Math.round(r.width))}px;max-width:360px;background:#202026;color:#ececf1;
        border-radius:10px;box-shadow:0 0 0 1px rgba(255,255,255,.08),0 10px 30px rgba(0,0,0,.4);padding:5px;}
      .hd{font-size:11px;color:#8d8d99;padding:5px 9px 4px;display:flex;gap:6px;align-items:center}
      button{all:unset;display:flex;align-items:center;gap:9px;box-sizing:border-box;width:100%;padding:8px 9px;border-radius:7px;cursor:default}
      button:hover,button:focus{background:rgba(255,255,255,.08)}
      .k{width:22px;height:22px;border-radius:6px;background:#ff6a3d;display:grid;place-items:center;font-weight:700;font-size:11px;color:#fff;flex:none;text-transform:uppercase}
      .u{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.m{color:#8d8d99;font-size:11.5px}
      .g{background:#30a46c}.pw{font-family:Consolas,"Cascadia Mono",monospace;color:#c9c9d3;font-size:12px;letter-spacing:.02em}</style>
      <div class="box"><div class="hd">${offerNew ? 'Drift' : 'Saved in Drift'}</div></div>`;
    const box = root.querySelector('.box');
    if (offerNew) {
      if (!suggested) suggested = strongPassword();
      const b = document.createElement('button');
      b.innerHTML = `<span class="k g">✓</span><span><div class="u">Use a strong password</div><div class="pw"></div></span>`;
      b.querySelector('.pw').textContent = suggested;
      b.addEventListener('mousedown', (e) => {
        e.preventDefault();
        const pw = suggested; closePicker();
        // This field, and the confirm box next to it if it's empty.
        const fields = [...(anchor.form || document).querySelectorAll('input[type=password]')].filter(el => visible(el) && isNewPassword(el));
        for (const el of fields) if (el === anchor || !el.value) setValue(el, pw);
        anchor.focus();
      });
      box.append(b);
    }
    for (const a of (offerNew ? [] : accounts || [])) {
      const b = document.createElement('button');
      b.innerHTML = `<span class="k"></span><span><div class="u"></div><div class="m">••••••••</div></span>`;
      b.querySelector('.k').textContent = (a.username || '?')[0];
      b.querySelector('.u').textContent = a.username || '(no username)';
      b.addEventListener('mousedown', async (e) => {
        e.preventDefault();
        const cred = await ipcRenderer.invoke('pw-fill', a.id);
        closePicker();
        if (!cred) return;
        const pw = anchor.type === 'password' ? anchor : passwordFieldFor(anchor);
        const user = anchor.type === 'password' ? userFieldFor(anchor) : anchor;
        if (user && cred.username) setValue(user, cred.username);
        if (pw) setValue(pw, cred.password);
      });
      box.append(b);
    }
    document.documentElement.append(host);
    picker = host; picker.__for = anchor;
  }

  async function attach(pw) {
    if (seen.has(pw)) return;
    seen.add(pw);
    if (accounts === null) accounts = await ipcRenderer.invoke('pw-accounts').catch(() => []) || [];
    const user = userFieldFor(pw);
    for (const el of [pw, user].filter(Boolean)) {
      if (seen.has(el) && el !== pw) continue;
      seen.add(el);
      el.addEventListener('focus', () => showPicker(el));
      el.addEventListener('click', () => { if (!picker) showPicker(el); });
      el.addEventListener('blur', () => setTimeout(() => { if (picker && picker.__for === el) closePicker(); }, 150));   // not one another box just opened
      el.addEventListener('input', closePicker);
    }
    if (document.activeElement === pw || document.activeElement === user) showPicker(document.activeElement);
  }

  function scan() { document.querySelectorAll('input[type=password]').forEach(pw => { if (visible(pw)) attach(pw); }); }

  // Offer to save: remember what was typed and report it when the form is sent.
  let lastSent = '';
  function capture(pwEl) {
    const pw = pwEl && pwEl.value;
    if (!pw) return;
    const user = userFieldFor(pwEl);
    const key = (user ? user.value : '') + '\u0000' + pw;
    if (key === lastSent) return;
    lastSent = key;
    ipcRenderer.send('pw-submitted', { username: user ? user.value : '', password: pw });
  }
  const activePassword = (scope) => [...(scope || document).querySelectorAll('input[type=password]')].find(el => el.value);
  document.addEventListener('submit', (e) => capture(activePassword(e.target)), true);
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && e.target instanceof HTMLInputElement && (e.target.type === 'password' || e.target.form)) capture(activePassword(e.target.form));
  }, true);
  document.addEventListener('click', (e) => {
    const b = e.target.closest && e.target.closest('button, input[type=submit], [role=button]');
    if (b) { const pw = activePassword(b.form || b.closest('form')) || activePassword(); if (pw) capture(pw); }
  }, true);

  // Event-driven: look for sign-in fields once the page has loaded and whenever a text field
  // gets focus. (Watching the whole page for changes cost real CPU on busy sites like Twitch,
  // whose chat and player change the page many times a second.)
  const start = () => {
    scan();
    document.addEventListener('focusin', (e) => { if (e.target instanceof HTMLInputElement) scan(); }, true);
    window.addEventListener('scroll', closePicker, true);
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
}

// ---------------------------------------------------------------------------
// Saved forms: offer your saved name, email, phone and address on forms (Settings → Saved
// forms). Like passwords, this runs in the isolated world, the page only sees what you pick,
// and the main process checks the requesting frame's real address before handing anything
// over. Card fields are never touched. Only boxes you can see are filled, so a form can't
// hide extra boxes to collect more than it shows.
// ---------------------------------------------------------------------------
if (IS_WEB_PAGE && (location.protocol === 'https:' || /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname))) {
  let saved = null;           // { items: [{ id, label, sub }], motion } fetched on first use
  let picker = null;
  const visible = (el) => {
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== 'hidden';
  };
  const AC = { 'name': 'name', 'given-name': 'given', 'family-name': 'family', 'email': 'email', 'tel': 'phone', 'tel-national': 'phone',
    'organization': 'org', 'street-address': 'street', 'address-line1': 'street', 'address-line2': 'line2', 'address-level2': 'city',
    'address-level1': 'state', 'postal-code': 'zip', 'country': 'country', 'country-name': 'country' };
  const SKIP_AC = /^(cc-|username|current-password|new-password|one-time-code|bday|sex|url|photo|impp|language|transaction)/;
  const SKIP_TYPE = /^(password|hidden|submit|button|reset|checkbox|radio|file|image|range|color|date|datetime-local|month|week|time|search|url)$/;
  const SKIP_TEXT = /search|captcha|coupon|promo|voucher|gift|card|\bcc\b|cvv|cvc|security code|expir|user ?name|\blogin\b|password|\botp\b|verif|message|comment|subject|query|keyword|\bnote/;
  const NAME_NOT = /middle|nick|display|screen|\bpet\b|file|domain|host|team|project|product|event|group|channel|playlist|list|account|business|company|organi|recipient'?s? email/;
  const RULES = [
    ['email', /e ?mail/], ['phone', /phone|mobile|\btel\b|telephone|\bcell\b/], ['zip', /\bzip|postal|post ?code|postcode/],
    ['country', /country/], ['state', /\bstate\b|province|\bregion\b|prefecture/], ['city', /\bcity\b|\btown\b|locality|suburb/],
    ['line2', /address ?(line )?2|\bline ?2\b|\bapt\b|apartment|suite|\bunit\b|\baddr ?2\b/],
    ['street', /address|street|\baddr\b|\bline ?1\b/], ['org', /company|organi[sz]ation|business name|employer/],
    ['given', /first ?name|given ?name|\bfname\b|\bfirst\b|forename/], ['family', /last ?name|family ?name|surname|\blname\b|\blast\b/],
    ['name', /\bname\b|full ?name/],
  ];
  const words = (s) => String(s || '').replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[^A-Za-z0-9]+/g, ' ').toLowerCase();
  function labelText(el) {
    const bits = [];
    try { for (const l of el.labels || []) bits.push(l.textContent); } catch {}
    const by = el.getAttribute('aria-labelledby');
    if (by) for (const id of by.split(/\s+/)) { const n = document.getElementById(id); if (n) bits.push(n.textContent); }
    return bits.join(' ').slice(0, 200);
  }
  // Which saved detail a box asks for, or '' for none.
  function kindOf(el) {
    if (!(el instanceof HTMLInputElement || el instanceof HTMLSelectElement) || el.disabled || el.readOnly) return '';
    const isSel = el instanceof HTMLSelectElement;
    if (!isSel && SKIP_TYPE.test(el.type)) return '';
    const ac = (el.getAttribute('autocomplete') || '').toLowerCase().split(/\s+/).filter(t => !/^(section-|shipping|billing|home|work|mobile|fax|pager|on|off)/.test(t));
    const tok = ac[ac.length - 1] || '';
    if (tok && SKIP_AC.test(tok)) return '';
    let k = AC[tok] || '';
    if (!k) {
      if (!isSel && el.type === 'email') k = 'email';
      else if (!isSel && el.type === 'tel') k = 'phone';
      else {
        const t = words(`${el.name} ${el.id} ${el.getAttribute('placeholder') || ''} ${el.getAttribute('aria-label') || ''} ${labelText(el)}`);
        if (!t.trim() || SKIP_TEXT.test(t)) return '';
        for (const [kind, re] of RULES) if (re.test(t)) { if (kind === 'name' && NAME_NOT.test(t)) return ''; k = kind; break; }
      }
    }
    if (isSel && !['state', 'country'].includes(k)) return '';
    return k;
  }
  const scopeOf = (el) => el.form || el.closest('fieldset, [role=form], section, main') || document;
  const fieldsIn = (scope) => [...scope.querySelectorAll('input, select')].map(el => [el, kindOf(el)]).filter(([el, k]) => k && visible(el));
  // Sign-in and sign-up forms belong to the password picker.
  const hasPassword = (scope) => [...scope.querySelectorAll('input[type=password]')].some(visible);
  // A lone box needs a clear sign it's for this (a lone "name" box may be naming a playlist).
  function offerable(el, k) {
    const scope = scopeOf(el);
    if (hasPassword(scope)) return false;
    if (AC[(el.getAttribute('autocomplete') || '').toLowerCase().split(/\s+/).pop()] || k === 'email' || k === 'phone') return true;
    return fieldsIn(scope).length >= 2;
  }

  // US states and a few country names, so a dropdown can be set from either spelling.
  const STATES = { AL: 'Alabama', AK: 'Alaska', AZ: 'Arizona', AR: 'Arkansas', CA: 'California', CO: 'Colorado', CT: 'Connecticut', DE: 'Delaware',
    DC: 'District of Columbia', FL: 'Florida', GA: 'Georgia', HI: 'Hawaii', ID: 'Idaho', IL: 'Illinois', IN: 'Indiana', IA: 'Iowa', KS: 'Kansas',
    KY: 'Kentucky', LA: 'Louisiana', ME: 'Maine', MD: 'Maryland', MA: 'Massachusetts', MI: 'Michigan', MN: 'Minnesota', MS: 'Mississippi',
    MO: 'Missouri', MT: 'Montana', NE: 'Nebraska', NV: 'Nevada', NH: 'New Hampshire', NJ: 'New Jersey', NM: 'New Mexico', NY: 'New York',
    NC: 'North Carolina', ND: 'North Dakota', OH: 'Ohio', OK: 'Oklahoma', OR: 'Oregon', PA: 'Pennsylvania', RI: 'Rhode Island',
    SC: 'South Carolina', SD: 'South Dakota', TN: 'Tennessee', TX: 'Texas', UT: 'Utah', VT: 'Vermont', VA: 'Virginia', WA: 'Washington',
    WV: 'West Virginia', WI: 'Wisconsin', WY: 'Wyoming', PR: 'Puerto Rico' };
  const COUNTRIES = [['US', 'USA', 'United States', 'United States of America'], ['CA', 'CAN', 'Canada'], ['GB', 'UK', 'United Kingdom', 'Great Britain'],
    ['AU', 'AUS', 'Australia'], ['IE', 'Ireland'], ['MX', 'Mexico'], ['DE', 'Germany'], ['FR', 'France'], ['IT', 'Italy'], ['ES', 'Spain']];
  const n = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  function spellings(kind, v) {
    const out = new Set([n(v)]);
    if (kind === 'state') for (const [ab, full] of Object.entries(STATES)) if (n(ab) === n(v) || n(full) === n(v)) { out.add(n(ab)); out.add(n(full)); }
    if (kind === 'country') for (const set of COUNTRIES) if (set.some(s => n(s) === n(v))) set.forEach(s => out.add(n(s)));
    return out;
  }
  function pick(sel, kind, v) {
    const want = spellings(kind, v);
    const o = [...sel.options].find(o => want.has(n(o.value)) || want.has(n(o.textContent)));
    return o ? o.value : null;
  }
  // Fit what's saved to the box: digits only for a short phone box, the first five of a ZIP+4.
  function fit(el, kind, v) {
    const max = el.maxLength > 0 ? el.maxLength : 0;
    if (kind === 'phone' && max && v.length > max) { const d = v.replace(/\D/g, ''); v = d.length > max ? d.slice(-max) : d; }
    if (kind === 'zip' && max && v.length > max) v = v.slice(0, max);
    return v;
  }

  let glow = true;
  function put(el, v) {
    if (el instanceof HTMLSelectElement) { if (el.value === v) return false; el.value = v; }
    else { el.focus(); el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); }
    el.dispatchEvent(new Event('change', { bubbles: true }));
    // The same short green glow as a filled password, unless animations are off.
    if (glow) try { if (el.animate) el.animate([{ boxShadow: '0 0 0 3px rgba(48,164,108,.6)', backgroundColor: 'rgba(48,164,108,.12)' }, { boxShadow: '0 0 0 3px rgba(48,164,108,0)', backgroundColor: 'rgba(48,164,108,0)' }], { duration: 900, easing: 'ease-out' }); } catch {}
    return true;
  }
  // Fill every empty box of the form from one saved entry, and the box you were in.
  function fill(anchor, data) {
    const list = fieldsIn(scopeOf(anchor));
    const hasSplit = list.some(([, k]) => k === 'given' || k === 'family');
    let count = 0;
    for (const [el, k] of list) {
      let v = data[k] || '';
      if (k === 'name' && hasSplit && data.given) v = data.given;   // "Name" next to a "Last name" box means the first name
      if (!v) continue;
      if (el !== anchor && el.value && !(el instanceof HTMLSelectElement)) continue;
      if (el instanceof HTMLSelectElement) { const o = pick(el, k, v); if (o != null && put(el, o)) count++; continue; }
      if (put(el, fit(el, k, v))) count++;
    }
    anchor.focus();
    return count;
  }

  function closePicker() { if (picker) { picker.remove(); picker = null; } }
  function showPicker(el) {
    closePicker();
    if (!saved || !saved.items.length) return;
    const r = el.getBoundingClientRect();
    const host = document.createElement('div');
    host.style.cssText = `position:fixed;z-index:2147483647;left:${Math.round(r.left)}px;top:${Math.round(r.bottom + 4)}px;`;
    const root = host.attachShadow({ mode: 'closed' });
    root.innerHTML = `<style>
      .box{font:13px/1.3 "Segoe UI",system-ui,sans-serif;min-width:${Math.max(240, Math.min(360, Math.round(r.width)))}px;max-width:360px;background:#202026;color:#ececf1;
        border-radius:10px;box-shadow:0 0 0 1px rgba(255,255,255,.08),0 10px 30px rgba(0,0,0,.4);padding:5px;transform-origin:top left}
      .hd{font-size:11px;color:#8d8d99;padding:5px 9px 4px}
      button{all:unset;display:flex;align-items:center;gap:9px;box-sizing:border-box;width:100%;padding:8px 9px;border-radius:7px;cursor:default}
      button:hover,button:focus{background:rgba(255,255,255,.08)}
      .k{width:22px;height:22px;border-radius:6px;background:#ff6a3d;display:grid;place-items:center;font-weight:700;font-size:11px;color:#fff;flex:none;text-transform:uppercase}
      .t{min-width:0}.u,.m{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.m{color:#8d8d99;font-size:11.5px}
      .ft{border-top:1px solid rgba(255,255,255,.07);margin-top:4px;padding-top:4px}.ft button{color:#a9a9b6;font-size:12px;padding:6px 9px}</style>
      <div class="box"><div class="hd">Saved in Drift</div></div>`;
    const box = root.querySelector('.box');
    for (const a of saved.items) {
      const b = document.createElement('button');
      b.innerHTML = `<span class="k"></span><span class="t"><div class="u"></div><div class="m"></div></span>`;
      b.querySelector('.k').textContent = (a.label || '?')[0];
      b.querySelector('.u').textContent = a.label;
      b.querySelector('.m').textContent = a.sub || '';
      b.addEventListener('mousedown', async (e) => {
        e.preventDefault();
        if (!e.isTrusted) return;
        const data = await ipcRenderer.invoke('af-fill', a.id).catch(() => null);
        closePicker();
        if (data) fill(el, data);
      });
      box.append(b);
    }
    const ft = document.createElement('div'); ft.className = 'ft';
    const m = document.createElement('button'); m.textContent = 'Manage saved info…';
    m.addEventListener('mousedown', (e) => { e.preventDefault(); if (e.isTrusted) { closePicker(); ipcRenderer.send('af-manage'); } });
    ft.append(m); box.append(ft);
    document.documentElement.append(host);
    picker = host; picker.__for = el;
    if (saved.motion) try { box.animate([{ opacity: 0, transform: 'translateY(-4px) scale(.98)' }, { opacity: 1, transform: 'none' }], { duration: 160, easing: 'cubic-bezier(.2,.8,.3,1)' }); } catch {}
  }

  const hooked = new WeakSet();
  async function consider(el) {
    const k = kindOf(el); if (!k || !visible(el)) return;
    if (!hooked.has(el)) {
      hooked.add(el);
      el.addEventListener('click', () => { if (!picker && !el.value && document.activeElement === el) consider(el); });
      el.addEventListener('blur', () => setTimeout(() => { if (picker && picker.__for === el) closePicker(); }, 150));
      el.addEventListener('input', () => { if (picker && picker.__for === el) closePicker(); });
    }
    if (el.value && !(el instanceof HTMLSelectElement)) return;
    if (el instanceof HTMLSelectElement) return;   // dropdowns are filled along with the rest, not offered on their own
    if (!offerable(el, k)) return;
    if (saved === null) {
      saved = await ipcRenderer.invoke('af-list').catch(() => null) || { items: [], motion: false };
      glow = saved.motion !== false;
      setTimeout(() => { saved = null; }, 30000);   // pick up changes made in Settings
    }
    if (document.activeElement === el) showPicker(el);
  }
  // Remember what a sent form held, so Drift can offer to save a new address.
  let lastSent = '';
  function capture(scope) {
    if (!scope || hasPassword(scope)) return;
    const out = {};
    for (const [el, k] of fieldsIn(scope)) {
      let v = el instanceof HTMLSelectElement ? (el.selectedOptions[0] ? el.selectedOptions[0].textContent : '') : el.value;
      v = String(v || '').trim(); if (v && !out[k]) out[k] = v.slice(0, 200);
    }
    if (!out.street || !(out.name || out.given || out.email)) return;
    const key = JSON.stringify(out); if (key === lastSent) return; lastSent = key;
    ipcRenderer.send('af-submitted', out);
  }
  const start = () => {
    document.addEventListener('focusin', (e) => { if (e.isTrusted && e.target instanceof HTMLInputElement) consider(e.target); }, true);
    window.addEventListener('scroll', () => { if (picker) closePicker(); }, true);
    document.addEventListener('submit', (e) => { if (e.isTrusted) capture(e.target); }, true);
    document.addEventListener('click', (e) => {
      if (!e.isTrusted) return;
      const b = e.target.closest && e.target.closest('button, input[type=submit], [role=button]');
      if (b) { const f = b.form || b.closest('form'); if (f) capture(f); }
    }, true);
    if (document.activeElement instanceof HTMLInputElement) consider(document.activeElement);
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
}

// ---------------------------------------------------------------------------
// Links: when the pointer rests on a link to another site (or presses it), ask Drift to open
// the connection to that site early, so the page starts loading sooner after the click.
// ---------------------------------------------------------------------------
if (IS_WEB_PAGE && /^https?:$/.test(location.protocol)) {
  let hoverTimer = 0, lastOrigin = '';
  const ask = (a) => {
    let u; try { u = new URL(a.href, location.href); } catch { return; }
    if (!/^https?:$/.test(u.protocol) || u.origin === location.origin || u.origin === lastOrigin) return;
    lastOrigin = u.origin;
    ipcRenderer.send('drift-preconnect', u.origin);
  };
  document.addEventListener('mouseover', (e) => {
    const a = e.target && e.target.closest ? e.target.closest('a[href]') : null;
    clearTimeout(hoverTimer);
    if (a) hoverTimer = setTimeout(() => ask(a), 150);
  }, { passive: true, capture: true });
  document.addEventListener('pointerdown', (e) => {
    const a = e.target && e.target.closest ? e.target.closest('a[href]') : null;
    if (a) ask(a);
  }, { passive: true, capture: true });
}

// ---------------------------------------------------------------------------
// Pop-up blocker: tell Drift what each click or Enter/Space press landed on, so a page can't
// turn a click on plain content (or on a see-through layer over the page) into a pop-up ad.
// Listening on window in the capture phase, registered before any page script, so the page
// can't hide clicks from it. Only real (trusted) input counts.
// ---------------------------------------------------------------------------
if (IS_WEB_PAGE) {
  const CONTROLS = 'a[href],button,input,select,textarea,label,summary,option,audio,[role=button],[role=link],[role=menuitem],[role=tab],[role=option],[role=checkbox],[role=switch],[role=radio],[onclick],[contenteditable]';
  const report = (e, el) => {
    if (!e.isTrusted) return;
    let interactive = false, link = '';
    try {
      if (el && el.nodeType !== 1) el = el.parentElement;
      if (el && el.closest) {
        const hit = el.closest(CONTROLS);
        interactive = !!hit || getComputedStyle(el).cursor === 'pointer';
        // A layer covering most of the window is how click-hijacking ads catch every click.
        const box = (hit || el).getBoundingClientRect();
        if (box.width * box.height > innerWidth * innerHeight * 0.6) interactive = false;
        const a = interactive && hit && hit.closest('a[href]');
        if (a) {
          const u = new URL(a.href, location.href);
          if (/^https?:$/.test(u.protocol) && !(u.origin === location.origin && u.pathname === location.pathname && u.search === location.search)) link = u.href;
        }
      }
    } catch {}
    ipcRenderer.send('drift-act', interactive, link);
  };
  window.addEventListener('pointerdown', (e) => report(e, e.composedPath()[0] || e.target), { capture: true, passive: true });
  window.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') report(e, document.activeElement); }, { capture: true, passive: true });

  // Glance: Alt+click a link to preview it over the page (Chromium would download it instead).
  // Starts as the button goes down, not when it comes back up, so the preview loads sooner; the
  // click that follows is swallowed.
  const altLink = (e) => {
    if (!e.isTrusted || !e.altKey || e.ctrlKey || e.shiftKey || e.metaKey || e.button !== 0) return null;
    const t = e.composedPath()[0] || e.target;
    const a = t && t.closest ? t.closest('a[href]') : null;
    return a && /^https?:/i.test(a.href) ? a : null;
  };
  let glanced = 0;
  window.addEventListener('pointerdown', (e) => {
    const a = altLink(e); if (!a) return;
    glanced = Date.now();
    ipcRenderer.send('drift-glance', a.href);
  }, { capture: true });
  for (const type of ['mousedown', 'mouseup', 'click', 'auxclick']) window.addEventListener(type, (e) => {
    if (Date.now() - glanced < 3000 && altLink(e)) { e.preventDefault(); e.stopImmediatePropagation(); }
  }, { capture: true });
}

// ---------------------------------------------------------------------------
// Picture in picture: a small button over a video while the pointer is on it. It lives in a
// closed shadow root so page styles can't touch it, and is only created once a video shows up.
// ---------------------------------------------------------------------------
if (IS_WEB_PAGE) {
  const videos = document.getElementsByTagName('video');   // live list, nothing to keep in sync
  let host = null, btn = null, target = null, hideTimer = 0, lastMove = 0;
  const build = () => {
    host = document.createElement('drift-pip');
    const root = host.attachShadow({ mode: 'closed' });
    root.innerHTML = `<style>
      :host { all: initial; position: fixed; z-index: 2147483647; display: none; }
      button { all: unset; box-sizing: border-box; display: flex; align-items: center; gap: 6px; height: 30px; padding: 0 10px 0 8px;
        border-radius: 999px; background: rgba(20,20,24,.72); color: #fff; font: 600 12px/1 "Segoe UI", system-ui, sans-serif;
        backdrop-filter: blur(8px); box-shadow: 0 2px 10px rgba(0,0,0,.35); cursor: pointer; opacity: 0; transition: opacity .15s; }
      :host(.on) button { opacity: .92; } button:hover { opacity: 1 !important; background: rgba(20,20,24,.88); }
      svg { width: 16px; height: 16px; fill: none; stroke: currentColor; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; }
    </style><button title="Picture in picture"><svg viewBox="0 0 24 24"><rect x="2.5" y="4.5" width="19" height="15" rx="2"/><rect x="12" y="11.5" width="7" height="5" rx="1" fill="currentColor" stroke="none"/></svg><span>Pop out</span></button>`;
    btn = root.querySelector('button');
    btn.addEventListener('pointerdown', (e) => { e.stopPropagation(); e.preventDefault(); }, true);
    btn.addEventListener('click', (e) => {
      e.stopPropagation(); e.preventDefault();
      const v = target; if (!v) return;
      if (document.pictureInPictureElement === v) { document.exitPictureInPicture().catch(() => {}); return; }
      try { v.disablePictureInPicture = false; } catch {}
      v.requestPictureInPicture().catch(() => {});
      hide();
    }, true);
    document.documentElement.appendChild(host);
  };
  const hide = () => { if (host) { host.classList.remove('on'); host.style.display = 'none'; } target = null; };
  const show = (v, r) => {
    if (!host || !host.isConnected) build();
    target = v;
    host.style.display = 'block';
    host.style.left = Math.max(4, r.right - 110) + 'px';
    host.style.top = Math.max(4, r.top + 10) + 'px';
    requestAnimationFrame(() => host && host.classList.add('on'));
    clearTimeout(hideTimer); hideTimer = setTimeout(hide, 2500);
  };
  document.addEventListener('mousemove', (e) => {
    if (!videos.length) return;
    const now = performance.now(); if (now - lastMove < 120) return; lastMove = now;
    if (document.fullscreenElement) { hide(); return; }
    if (host && e.composedPath()[0] === host) { clearTimeout(hideTimer); return; }
    for (const v of videos) {
      const r = v.getBoundingClientRect();
      if (r.width < 220 || r.height < 124 || v === document.pictureInPictureElement || !v.isConnected) continue;
      if (e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom) { show(v, r); return; }
    }
    if (target) hide();
  }, { passive: true, capture: true });
  document.addEventListener('fullscreenchange', hide);
}

// ---------------------------------------------------------------------------
// Chrome Web Store: Drift installs extensions from it, so its "Switch to Chrome to install
// extensions" banner is wrong here. Hidden (only on the store, only when the page changes).
// ---------------------------------------------------------------------------
if (IS_WEB_PAGE && location.hostname === 'chromewebstore.google.com') {
  const RE = /switch to (chrome|drift) to install/i;
  let t = 0;
  const sweep = () => {
    t = 0;
    const w = document.createTreeWalker(document.body || document.documentElement, NodeFilter.SHOW_TEXT);
    for (let n; (n = w.nextNode());) {
      if (!RE.test(n.nodeValue)) continue;
      // The banner is the nearest box around the message that also holds its "Install" button.
      let el = n.parentElement;
      for (let i = 0; el && i < 6; i++, el = el.parentElement) {
        if (el.querySelector('a, button') && el.getBoundingClientRect().height < 160) { el.style.setProperty('display', 'none', 'important'); break; }
      }
    }
  };
  const later = () => { if (!t) t = setTimeout(sweep, 150); };
  const start = () => { sweep(); new MutationObserver(later).observe(document.body, { childList: true, subtree: true }); };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
}

// ---------------------------------------------------------------------------
// Site tweaks that need code (toolbar → tweaks button; list in tweaks.js). Only on these
// sites, only in the page's main frame, and each one only while you have it switched on.
// ---------------------------------------------------------------------------
if (IS_WEB_PAGE && location.protocol === 'https:' && window === window.top && /(^|\.)(youtube\.com|twitch\.tv|x\.com|twitter\.com)$/.test(location.hostname)) {
  let on = new Set(), started = false;
  const has = (id) => on.has(id);
  const store = {
    get(k, d) { try { const v = JSON.parse(localStorage.getItem(k)); return v == null ? d : v; } catch { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} },
  };
  const apply = (list) => { on = new Set(Array.isArray(list) ? list : []); if (!started) { started = true; start(); } early(); };
  ipcRenderer.invoke('drift-tweaks').then(apply, () => {});
  ipcRenderer.on('drift-tweaks', (_e, list) => apply(list));
  const host = location.hostname;
  const isYT = /youtube\.com$/.test(host), isTW = /twitch\.tv$/.test(host), isX = /(x|twitter)\.com$/.test(host);

  // Things that have to be in place before the site's player starts.
  function early() {
    if (isTW && has('tw.quality')) store.set('video-quality', { default: 'chunked' });   // chunked = Source
    if (isTW && has('tw.volume')) { const v = twSaved(); if (v != null) store.set('volume', v); }
  }

  // --- YouTube: sponsor segments and playback speed
  let vid = '', segs = [], skipped = new Set(), undone = new Set(), metaAt = 0, ownRate = false;
  const ytVideoId = () => { const u = new URL(location.href); return u.pathname === '/watch' ? (u.searchParams.get('v') || '') : ((u.pathname.match(/^\/(?:shorts|live)\/([\w-]{11})/) || [])[1] || ''); };
  const mainVideo = (el) => el && el.tagName === 'VIDEO' && (el.classList.contains('html5-main-video') || el.closest('#movie_player, .html5-video-player'));
  const adShowing = () => !!document.querySelector('.ad-showing');
  function ytMeta(v) {
    metaAt = Date.now();
    const id = ytVideoId();
    if (id !== vid) {
      vid = id; segs = []; skipped = new Set(); undone = new Set();
      if (id && has('yt.sponsor')) ipcRenderer.invoke('sb-segments', id).then((s) => { if (vid === id && Array.isArray(s)) segs = s; }, () => {});
    }
    if (has('yt.speed') && !adShowing()) {
      const r = store.get('drift-yt-speed', 1);
      if (r !== 1 && r >= 0.25 && r <= 4) setTimeout(() => { if (v.playbackRate !== r) { ownRate = true; v.playbackRate = r; } }, 300);
    }
  }
  function ytTime(v) {
    if (!has('yt.sponsor') || !segs.length || adShowing() || v.paused) return;
    const t = v.currentTime;
    for (const [s, e, cat] of segs) {
      const key = s.toFixed(1);
      if (t >= s && t < e - 0.4 && !skipped.has(key) && !undone.has(key)) {
        skipped.add(key); v.currentTime = Math.min(e, v.duration || e);
        ipcRenderer.send('sb-skipped', cat, s);
        break;
      }
    }
  }
  function ytRate(v) {
    if (ownRate) { ownRate = false; return; }
    if (!has('yt.speed') || adShowing() || Date.now() - metaAt < 1500) return;   // YouTube resets to 1× for each new video
    store.set('drift-yt-speed', v.playbackRate);
  }
  ipcRenderer.on('sb-undo', (_e, at) => {
    const v = document.querySelector('video.html5-main-video') || document.querySelector('video');
    if (!v || typeof at !== 'number') return;
    undone.add(at.toFixed(1)); v.currentTime = at;
  });

  // --- Twitch: each channel's volume
  const TW_RESERVED = /^(directory|videos|clips|search|settings|subscriptions|inventory|wallet|drops|downloads|jobs|p|u|turbo|friends|moderator|popout|embed)$/i;
  const twChannel = () => { const s = location.pathname.split('/')[1] || ''; return /^[a-z0-9_]{3,25}$/i.test(s) && !TW_RESERVED.test(s) ? s.toLowerCase() : ''; };
  const twSaved = () => { const c = twChannel(), m = store.get('drift-tw-vol', {}); return c && typeof m[c] === 'number' ? m[c] : null; };
  let twOwn = false, twChan = '';
  function twMeta(v) {
    twChan = twChannel();
    const s = has('tw.volume') ? twSaved() : null;
    if (s != null && Math.abs(v.volume - s) > 0.01) { twOwn = true; v.volume = s; store.set('volume', s); }
  }
  function twVolume(v) {
    if (twOwn) { twOwn = false; return; }
    const c = twChannel();
    if (!has('tw.volume') || !c || c !== twChan) return;
    const m = store.get('drift-tw-vol', {}); m[c] = Math.round(v.volume * 100) / 100;
    const keys = Object.keys(m); if (keys.length > 300) delete m[keys[0]];
    store.set('drift-tw-vol', m);
  }

  // --- X: start Home on Following
  function xFollowing() {
    if (!has('x.following') || !/^\/home\/?$/.test(location.pathname)) return;
    let tries = 0;
    const look = () => {
      // X's current layout marks its Home tabs with data-pinned-timeline; the older one is primaryColumn.
      const fol = document.querySelector('main [role="tab"][data-pinned-timeline="following"]');
      if (fol) { if (!fol.hasAttribute('data-active') && fol.getAttribute('aria-selected') !== 'true') fol.click(); return; }
      const tabs = document.querySelectorAll('[data-testid="primaryColumn"] [role="tablist"] [role="tab"]');
      if (tabs.length >= 2) { if (tabs[0].getAttribute('aria-selected') === 'true') tabs[1].click(); return; }
      if (++tries < 40) setTimeout(look, 250);
    };
    look();
  }

  function start() {
    if (isYT) {
      document.addEventListener('loadedmetadata', (e) => { if (mainVideo(e.target)) ytMeta(e.target); }, true);
      document.addEventListener('timeupdate', (e) => { if (mainVideo(e.target)) ytTime(e.target); }, true);
      document.addEventListener('ratechange', (e) => { if (mainVideo(e.target)) ytRate(e.target); }, true);
      const v = document.querySelector('video.html5-main-video'); if (v && v.readyState >= 1) ytMeta(v);
    }
    if (isTW) {
      document.addEventListener('loadedmetadata', (e) => { if (e.target.tagName === 'VIDEO') twMeta(e.target); }, true);
      document.addEventListener('volumechange', (e) => { if (e.target.tagName === 'VIDEO') twVolume(e.target); }, true);
    }
    if (isX) { if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', xFollowing, { once: true }); else xFollowing(); }
  }
}

// ---------------------------------------------------------------------------
// Picture in picture: as a video pops out, a frame the size of the video shrinks toward the
// bottom-right corner, where the floating window opens. Only an outline over the page for a
// moment: the video itself is never touched. Off with Settings → Look → Animations.
if (IS_WEB_PAGE) {
  document.addEventListener('enterpictureinpicture', (e) => {
    const v = e.target; if (!v || !v.getBoundingClientRect) return;
    let ok = true; try { ok = ipcRenderer.sendSync('drift-motion') !== false; } catch {}
    if (!ok) return;
    const r = v.getBoundingClientRect(); if (r.width < 40 || r.height < 30) return;
    const g = document.createElement('drift-pip');
    g.style.cssText = `all:initial;position:fixed;left:${r.left}px;top:${r.top}px;width:${r.width}px;height:${r.height}px;z-index:2147483647;pointer-events:none;border-radius:12px;background:rgba(10,10,14,.35);box-shadow:0 0 0 2px rgba(255,255,255,.85),0 12px 34px rgba(0,0,0,.45);transform-origin:0 0;`;
    document.documentElement.appendChild(g);
    const s = Math.min(1, 320 / r.width), dx = innerWidth - 24 - r.width * s - r.left, dy = innerHeight - 24 - r.height * s - r.top;
    g.animate([{ transform: 'none', opacity: 1, borderRadius: '12px' }, { transform: `translate(${dx}px, ${dy}px) scale(${s})`, opacity: 1, borderRadius: '24px', offset: .8 }, { transform: `translate(${dx}px, ${dy}px) scale(${s})`, opacity: 0, borderRadius: '24px' }],
      { duration: 560, easing: 'cubic-bezier(.3,.9,.3,1)' }).finished.then(() => g.remove(), () => g.remove());
    setTimeout(() => g.remove(), 900);   // (and gone even if the tab is hidden and the animation never runs)
  }, true);
}

// ---------------------------------------------------------------------------
// History search by words on the page: Drift asks once, a few seconds after the page has
// loaded (see grabPageWords in main.js). Reads only text already on the page, no layout, and
// never what's in boxes you type in, editable areas or scripts. At most a few thousand letters.
// ---------------------------------------------------------------------------
if (IS_WEB_PAGE && /^https?:$/.test(location.protocol) && window === window.top) {
  // Menus, headers, footers and side columns say the same on every page of a site: left out
  // (and on YouTube the guide, the Up next list and comments, so a video is found by its own words).
  const SKIP = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEXTAREA', 'INPUT', 'SELECT', 'OPTION', 'TEMPLATE', 'SVG', 'CANVAS', 'IFRAME', 'OBJECT', 'CODE', 'PRE',
    'NAV', 'HEADER', 'FOOTER', 'ASIDE', 'BUTTON', 'DIALOG', 'YTD-MASTHEAD', 'YTD-GUIDE-RENDERER', 'YTD-MINI-GUIDE-RENDERER', 'TP-YT-APP-DRAWER', 'YTD-COMMENTS', 'YTD-WATCH-NEXT-SECONDARY-RESULTS-RENDERER']);
  const SKIP_ROLES = new Set(['navigation', 'banner', 'contentinfo', 'complementary', 'menu', 'menubar', 'dialog', 'search']);
  const LIMIT = 2600;
  function pageWords() {
    const root = document.querySelector('main, [role=main], article') || document.body;
    if (!root) return '';
    const parts = [];
    let n = 0;
    const walk = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
      acceptNode: (node) => {
        if (node.nodeType === 1) {
          if (SKIP.has(node.tagName.toUpperCase()) || node.hasAttribute('contenteditable') || node.hidden || node.getAttribute('aria-hidden') === 'true' || SKIP_ROLES.has(node.getAttribute('role'))) return NodeFilter.FILTER_REJECT;
          return NodeFilter.FILTER_SKIP;
        }
        return NodeFilter.FILTER_ACCEPT;
      },
    });
    let steps = 0;
    while (n < LIMIT && steps++ < 40000) {
      const node = walk.nextNode(); if (!node) break;
      const t = node.nodeValue.replace(/\s+/g, ' ').trim();
      if (t.length < 2) continue;
      parts.push(t); n += t.length + 1;
    }
    return parts.join(' ').slice(0, LIMIT);
  }
  ipcRenderer.on('drift-pagetext-grab', (_e, url) => {
    if (url !== location.href) return;
    const go = () => { if (url !== location.href) return; try { const t = pageWords(); if (t.length >= 20) ipcRenderer.send('drift-pagetext', url, t); } catch {} };
    if (typeof requestIdleCallback === 'function') requestIdleCallback(go, { timeout: 4000 }); else setTimeout(go, 0);
  });
}
