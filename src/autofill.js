// Saved forms: your name, email, phone and address, kept like saved passwords (encrypted at
// rest with the OS keystore, Windows DPAPI via Electron safeStorage) and offered on web forms.
// No card details: those stay out of Drift on purpose.

const fs = require('fs');
const crypto = require('crypto');
const { safeStorage } = require('electron');

// Everything one saved entry can hold. The page script (page-preload.js) uses the same names.
const FIELDS = ['name', 'given', 'family', 'email', 'phone', 'org', 'street', 'line2', 'city', 'state', 'zip', 'country'];
const MAX = { name: 120, given: 80, family: 80, email: 200, phone: 40, org: 120, street: 200, line2: 120, city: 100, state: 80, zip: 20, country: 80 };

function clean(fields) {
  const out = {};
  for (const k of FIELDS) out[k] = String((fields && fields[k]) || '').replace(/[\r\n\t]+/g, ' ').trim().slice(0, MAX[k]);
  // One name box or two: keep both forms in step so either kind of form can be filled.
  if (!out.name && (out.given || out.family)) out.name = [out.given, out.family].filter(Boolean).join(' ');
  if (out.name && !out.given && !out.family) {
    const parts = out.name.split(/\s+/);
    if (parts.length > 1) { out.family = parts.pop(); out.given = parts.join(' '); } else out.given = out.name;
  }
  return out;
}
const isEmpty = (f) => !FIELDS.some(k => f[k]);
const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9@]/g, '');

class Autofill {
  constructor(file) {
    this.file = file;
    this.entries = [];
    this.encrypted = false;
    this.load();
  }

  canEncrypt() {
    try { return safeStorage.isEncryptionAvailable(); } catch { return false; }
  }

  load() {
    let raw;
    try { raw = JSON.parse(fs.readFileSync(this.file, 'utf8')); } catch { return; }
    try {
      const json = raw.enc ? safeStorage.decryptString(Buffer.from(raw.data, 'base64')) : raw.data;
      const data = JSON.parse(json);
      this.entries = (data.entries || []).filter(e => e && e.id).map(e => ({ ...clean(e), id: e.id, created: e.created || 0, updated: e.updated || 0, used: e.used || 0 }));
      this.encrypted = !!raw.enc;
    } catch (e) {
      console.error('[autofill] could not decrypt saved forms:', e.message);
      // Keep the unreadable file instead of overwriting it.
      try { fs.copyFileSync(this.file, this.file + '.unreadable'); } catch {}
    }
  }

  save() {
    const json = JSON.stringify({ entries: this.entries });
    const enc = this.canEncrypt();
    const out = enc ? { enc: true, data: safeStorage.encryptString(json).toString('base64') } : { enc: false, data: json };
    const tmp = this.file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(out), { mode: 0o600 });
    fs.renameSync(tmp, this.file);
    this.encrypted = enc;
  }

  get(id) { return this.entries.find(e => e.id === id) || null; }

  // Most recently used first.
  sorted() { return [...this.entries].sort((a, b) => (b.used || 0) - (a.used || 0) || (b.updated || 0) - (a.updated || 0)); }

  add(fields) {
    const f = clean(fields); if (isEmpty(f)) return null;
    const e = { ...f, id: crypto.randomUUID(), created: Date.now(), updated: Date.now(), used: 0 };
    this.entries.push(e); this.save();
    return e;
  }

  update(id, fields) {
    const e = this.get(id); if (!e) return null;
    const f = clean(fields); if (isEmpty(f)) return null;
    Object.assign(e, f, { updated: Date.now() });
    this.save();
    return e;
  }

  remove(id) { this.entries = this.entries.filter(e => e.id !== id); this.save(); }
  markUsed(id) { const e = this.get(id); if (e) { e.used = Date.now(); this.save(); } }

  // Is what a form sent already saved? (Same street and ZIP, or no street and the same email.)
  // Returns the entry it matches, so new details can be added to it.
  match(fields) {
    const f = clean(fields);
    return this.entries.find(e => (f.street && norm(e.street) === norm(f.street) && (!f.zip || !e.zip || norm(e.zip) === norm(f.zip)))
      || (!f.street && f.email && norm(e.email) === norm(f.email))) || null;
  }
  // What a sent form would add to an entry it matches (empty if nothing new).
  additions(e, fields) {
    const f = clean(fields), add = {};
    for (const k of FIELDS) if (f[k] && !e[k]) add[k] = f[k];
    return add;
  }

  // One short line for a picker or list: the name, then where.
  static label(e) { return e.name || e.email || e.org || e.street || 'Saved info'; }
  static summary(e) {
    const where = [e.street, e.city, e.state].filter(Boolean).join(', ');
    return [where, e.email, e.phone].filter(Boolean).filter(s => s !== Autofill.label(e))[0] || '';
  }
}

module.exports = { Autofill, FIELDS, clean };
