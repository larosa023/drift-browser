// Words on the pages you visit, so History can find a page by what it said, not only by its
// title (drift://history, Sites). Kept only on this PC, in pagetext.jsonl beside history.json:
// the first few thousand characters of each page's text, nothing from private windows, mail or
// banking sites. New pages are added as a line at the end of the file (cheap while browsing);
// the file is read only when you search History, and rewritten without old copies when it
// has grown. Nothing is held in memory once a search is a minute old.
const fs = require('fs');

const MAX_PAGES = 2500;     // the newest pages kept (history itself keeps 4000)
const MAX_CHARS = 2500;     // of each page's text
const FREE_AFTER = 60000;   // ms after the last search before the words are let go

class PageText {
  constructor(filePath) {
    this.file = filePath;
    this.map = null;          // url -> text, oldest first (only while searching)
    this.lines = 0;
    this.freeTimer = null;
    this.recent = new Map();  // url -> text added this run (so a page seen again isn't written twice)
  }

  // Read the file into memory (in the background: it can be a few MB); rewrite it when it
  // holds many old copies or too many pages.
  async load() {
    clearTimeout(this.freeTimer);
    this.freeTimer = setTimeout(() => { this.map = null; }, FREE_AFTER);
    if (this.freeTimer.unref) this.freeTimer.unref();
    if (this.map) return this.map;
    if (!this.loading) this.loading = (this.writing || Promise.resolve()).then(() => fs.promises.readFile(this.file, 'utf8')).catch(() => '').then((raw) => {
      this.loading = null;
      const late = this.late || []; this.late = null;
      if (this.map) return this.map;   // cleared meanwhile
      const map = new Map(); let lines = 0;
      for (const line of raw.split('\n')) {
        if (!line) continue;
        lines++;
        let o; try { o = JSON.parse(line); } catch { continue; }
        if (!o || typeof o.u !== 'string') continue;
        map.delete(o.u);
        if (typeof o.t === 'string' && o.t) map.set(o.u, o.t);
      }
      for (const [u, t] of late) { map.delete(u); map.set(u, t); }   // pages added while it was being read
      while (map.size > MAX_PAGES) map.delete(map.keys().next().value);
      this.map = map; this.lines = lines;
      if (lines > map.size * 1.5 + 100) this.compact();
      return map;
    });
    return this.loading;
  }

  // Rewritten in one go (while nothing else writes: appends wait for it).
  compact() {
    if (!this.map) return;
    const out = [...this.map].map(([u, t]) => JSON.stringify({ u, t })).join('\n');
    const tmp = this.file + '.tmp';
    this.lines = this.map.size;
    this.writing = (this.writing || Promise.resolve()).then(() => fs.promises.writeFile(tmp, out ? out + '\n' : '')).then(() => fs.promises.rename(tmp, this.file))
      .catch((e) => console.error('pagetext compact', e.message));
  }

  append(o) {
    this.lines++;
    const line = JSON.stringify(o) + '\n';
    this.writing = (this.writing || Promise.resolve()).then(() => fs.promises.appendFile(this.file, line)).catch((e) => console.error('pagetext save', e.message));
  }

  static clean(text) {
    return String(text || '').replace(/\s+/g, ' ').trim().slice(0, MAX_CHARS);
  }

  add(url, text) {
    if (typeof url !== 'string' || !/^https?:/i.test(url) || url.length > 2048) return false;
    const t = PageText.clean(text);
    if (t.length < 20) return false;
    if (this.recent.get(url) === t) return false;
    this.recent.delete(url); this.recent.set(url, t);
    if (this.recent.size > 300) this.recent.delete(this.recent.keys().next().value);
    if (this.map) { this.map.delete(url); this.map.set(url, t); while (this.map.size > MAX_PAGES) this.map.delete(this.map.keys().next().value); }
    else if (this.loading) (this.late || (this.late = [])).push([url, t]);
    this.append({ u: url, t });
    return true;
  }

  async remove(urls) {
    const list = [...urls].filter(u => typeof u === 'string'); if (!list.length) return;
    for (const u of list) this.recent.delete(u);
    const map = await this.load();
    let n = 0; for (const u of list) if (map.delete(u)) n++;
    if (n) this.compact();
  }

  // Keep only pages still in your history (after it's trimmed or entries are removed).
  async keepOnly(has) {
    const map = await this.load();
    let n = 0; for (const u of [...map.keys()]) if (!has(u)) { map.delete(u); n++; }
    for (const u of [...this.recent.keys()]) if (!has(u)) this.recent.delete(u);
    if (n || this.lines > map.size) this.compact();
  }

  clear() {
    this.recent.clear(); this.map = new Map(); this.lines = 0;
    this.writing = (this.writing || Promise.resolve()).then(() => fs.promises.writeFile(this.file, '')).catch(() => {});
  }

  // Pages whose text has every word of the query, newest first, each with a short bit of
  // text around the first word found.
  async search(q, limit = 200) {
    const words = String(q || '').toLowerCase().split(/\s+/).filter(w => w.length > 1).slice(0, 8);
    if (!words.length) return [];
    const out = [];
    const entries = [...await this.load()].reverse();
    for (const [url, text] of entries) {
      const low = text.toLowerCase();
      if (!words.every(w => low.includes(w))) continue;
      const i = low.indexOf(words[0]);
      let from = Math.max(0, i - 50), to = Math.min(text.length, i + words[0].length + 110);
      if (from > 0) { const sp = text.indexOf(' ', from); if (sp > 0 && sp < i) from = sp + 1; }
      if (to < text.length) { const sp = text.lastIndexOf(' ', to); if (sp > i + words[0].length) to = sp; }
      out.push({ url, snippet: (from > 0 ? '…' : '') + text.slice(from, to) + (to < text.length ? '…' : '') });
      if (out.length >= limit) break;
    }
    return out;
  }
}

// Sites whose pages are never kept: mail, banking, payments.
function skipHost(host) {
  const h = String(host || '').toLowerCase();
  return /^(mail|webmail|inbox|outlook|accounts|login|signin|auth)\./.test(h)
    || /(^|\.)(bank|banking)[a-z0-9-]*\./.test(h) || /bank\./.test(h)
    || /(^|\.)(paypal|venmo|chase|wellsfargo|capitalone|americanexpress|amex|citi|discover|schwab|fidelity|vanguard|robinhood|coinbase|mint|intuit|irs)\.(com|gov)$/.test(h)
    || /(^|\.)(proton\.me|protonmail\.com|outlook\.live\.com|outlook\.office\.com|outlook\.office365\.com|icloud\.com|mail\.yahoo\.com)$/.test(h);
}

module.exports = { PageText, skipHost, MAX_CHARS };
