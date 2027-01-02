// Site tweaks: a few switches per site, shown under the toolbar's tweaks button only while
// you're on that site (YouTube, Twitch, X). Style tweaks are added to that site's pages by
// Drift (main.js); the ones that need code run in page-preload.js, only on that site.
// settings.tweaks holds only what you changed from these defaults.

const SITES = [
  { id: 'youtube', name: 'YouTube', hosts: /(^|\.)youtube\.com$/ },
  { id: 'twitch', name: 'Twitch', hosts: /(^|\.)twitch\.tv$/ },
  { id: 'x', name: 'X', hosts: /(^|\.)(x|twitter)\.com$/ },
];

const TWEAKS = [
  { id: 'yt.sponsor', site: 'youtube', on: false, name: 'Skip sponsor segments',
    desc: 'Jumps past sponsor reads and self-promotion, using the segments viewers mark on SponsorBlock' },
  { id: 'yt.shorts', site: 'youtube', on: true, name: 'Hide Shorts',
    desc: 'No Shorts shelves, tab or videos in your feeds',
    css: `ytd-reel-shelf-renderer, ytd-rich-shelf-renderer[is-shorts], ytd-rich-section-renderer:has(ytd-rich-shelf-renderer[is-shorts]),
      ytd-guide-entry-renderer:has(a[title="Shorts"]), ytd-mini-guide-entry-renderer[aria-label="Shorts"],
      ytd-rich-item-renderer:has(a[href^="/shorts/"]), ytd-video-renderer:has(a[href^="/shorts/"]), ytd-grid-video-renderer:has(a[href^="/shorts/"]),
      yt-chip-cloud-chip-renderer:has(yt-formatted-string[title="Shorts"]), grid-shelf-view-model:has(a[href^="/shorts/"]),
      ytm-shorts-lockup-view-model, ytm-shorts-lockup-view-model-v2 { display: none !important; }` },
  { id: 'yt.comments', site: 'youtube', on: false, name: 'Hide comments',
    desc: 'No comments under videos or beside Shorts. Live chat stays',
    css: `ytd-watch-flexy ytd-comments#comments, ytd-item-section-renderer[section-identifier="comment-item-section"],
      ytd-comments-entry-point-header-renderer, ytd-watch-flexy #comment-teaser,
      ytd-engagement-panel-section-list-renderer[target-id="engagement-panel-comments-section"],
      ytd-engagement-panel-section-list-renderer[target-id="comments-section"],
      ytd-reel-video-renderer #comments-button, ytd-shorts #comments-button { display: none !important; }` },
  { id: 'yt.related', site: 'youtube', on: false, name: 'Hide recommended videos',
    desc: 'No Up next list beside videos and no wall of suggestions when one ends. Playlists and live chat stay',
    css: `ytd-watch-flexy #related, ytd-watch-flexy ytd-watch-next-secondary-results-renderer,
      .html5-video-player .ytp-endscreen-content, .html5-video-player .html5-endscreen, .html5-video-player .ytp-fullscreen-grid,
      .html5-video-player .ytp-pause-overlay { display: none !important; }` },
  { id: 'yt.speed', site: 'youtube', on: false, name: 'Remember playback speed',
    desc: 'Every video plays at the speed you last picked' },
  { id: 'tw.quality', site: 'twitch', on: false, name: 'Always best quality',
    desc: 'Streams start in Source quality instead of Auto' },
  { id: 'tw.volume', site: 'twitch', on: false, name: "Remember each channel's volume",
    desc: 'A loud streamer stays quieter next time, a quiet one louder' },
  { id: 'x.following', site: 'x', on: false, name: 'Open on Following',
    desc: 'Home starts on the Following tab instead of For you' },
  { id: 'x.upsells', site: 'x', on: true, name: 'Hide Premium and Grok upsells',
    desc: '"Subscribe to Premium", "Get verified" and the floating Grok button',
    // X's current layout first (main + aside, xds-* parts), then the older data-testid layout.
    css: `main + aside > div > div > :is(section, [role="complementary"]):has(a[href^="/i/premium_sign_up"]),
      [data-slot="xds-callout"]:has(a[href^="/i/premium_sign_up"]), .mx-4.my-3:has([data-slot="xds-callout"] a[href^="/i/premium_sign_up"]),
      header[data-page-header] a[data-slot="xds-button"][href^="/i/premium_sign_up"], main a[data-slot="xds-button"][href^="/i/premium_sign_up"],
      [data-slot="xds-dock"] > [data-slot="xds-dock-window"]:has(> [data-slot="xds-dock-launcher"] [data-icon="icon-logo-grok"]),
      [data-testid="sidebarColumn"] div:has(> aside[aria-label*="Premium"]), [data-testid="sidebarColumn"] div:has(> div > aside[aria-label*="Premium"]),
      [data-testid="super-upsell-UpsellCardRenderer"], [data-testid="verified_profile_upsell"], [data-testid="GrokDrawer"],
      a[href="/i/premium_sign_up"], a[href="/i/verified-choose"], a[href^="/i/premium"] { display: none !important; }` },
  { id: 'x.sidebar', site: 'x', on: false, name: 'Hide the side column',
    desc: "What's happening, Who to follow and the rest, so only search stays",
    css: `main + aside > div > div > :not(:has(form[role="search"])):not(section:has(a[href^="/search-advanced"])),
      [data-testid="sidebarColumn"] section, [data-testid="sidebarColumn"] aside, [data-testid="sidebarColumn"] nav,
      [data-testid="sidebarColumn"] div:has(> section), [data-testid="sidebarColumn"] div:has(> aside) { display: none !important; }` },
];

const host = (url) => { try { return new URL(url).hostname.toLowerCase(); } catch { return ''; } };
function siteOf(url) {
  const h = host(url); if (!h || !/^https:/i.test(url)) return null;
  return SITES.find(s => s.hosts.test(h)) || null;
}
function isOn(saved, id) {
  const t = TWEAKS.find(x => x.id === id); if (!t) return false;
  return saved && typeof saved[id] === 'boolean' ? saved[id] : t.on;
}
// What the toolbar panel shows for a page: the site and its switches (null elsewhere).
function forUrl(url, saved) {
  const s = siteOf(url); if (!s) return null;
  return { site: s.id, name: s.name, items: TWEAKS.filter(t => t.site === s.id).map(t => ({ id: t.id, name: t.name, desc: t.desc, on: isOn(saved, t.id) })) };
}
module.exports = { SITES, TWEAKS, siteOf, isOn, forUrl };
