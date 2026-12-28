# Drift

A lightweight Chromium browser with Zen-style vertical tabs and Brave-style shields.

<p align="center">
  <img src="docs/preview.gif" alt="Drift in action: the new tab page, opening sites from the command bar, reader view, Essentials, dragging a tab into split view, and switching wallpapers" width="100%">
</p>
<p align="center"><sub>New tab, command bar, reader view, split view and wallpapers. The sites shown are local demo pages. <a href="docs/preview.mp4">Watch the MP4</a></sub></p>

## Install (Windows)

Download **Drift-Setup-x.y.z.exe** from [Releases](https://github.com/larosa023/drift-browser/releases/latest) and run it. Windows SmartScreen will warn the first time because the app isn't code-signed: click **More info → Run anyway**.

After that, Drift updates itself: it checks GitHub for new releases and downloads them in the background. Settings → About has **Check for updates** (with download progress) and **Restart to update**, which installs and reopens Drift with your tabs. The portable zip is also on each release but doesn't auto-update.

## Releasing a new version

1. Bump `version` in `package.json`, commit, and push to `main`.
2. GitHub Actions builds the installer on Windows and publishes release `v<version>` (pushes that don't change the version are skipped).
3. Installed copies of Drift update themselves.

## Run from source

Requires Node.js 20 or newer.

```
npm install
npm start
```

To build the Windows installer locally: `npm run dist` (output goes to `dist/`).

## Features

- **Multiple windows**: Ctrl+N or the taskbar menu opens a new window. Right-click a link or bookmark → *Open in new window* (folders: *Open all in new window*); right-click a tab → *Move to new window* (or *Move to window*). Drag a tab out of the sidebar and drop it anywhere outside the sidebar for a window of its own, or onto another Drift window to move it there. All open windows are restored next time.
- **Vertical tabs** in a resizable sidebar; drag a tab up or down to reorder. Drag the sidebar's edge all the way in (or click the sidebar icon at the top left) for an **icon-only sidebar**; rest the pointer on it to slide out the full sidebar, and it collapses again when you move off.
- **Pinned tabs** shown as tiles at the top (drag a tab up there, or right-click → Pin)
- **Command bar** (Ctrl+T / Ctrl+L): search, open sites, jump to open tabs and history. Sites you've visited autocomplete as you type ("tw" → twitch.tv); Esc clears the completion.
- **Shields = built-in uBlock Origin 1.75.0.** Click the shield in the address bar for its popup (per-site switch, counts, and the dynamic-filtering grid in advanced mode). Settings → Shields → *uBlock Origin dashboard* opens My filters, filter lists, and advanced settings. A lighter built-in blocker can be chosen instead.
- **Compact mode** (Ctrl+Alt+S): hides the sidebar; touch the left edge to peek at it
- **Tab sleeping**: background tabs are unloaded after 20 minutes to save memory
- **Chrome extensions**: click the puzzle icon → *Get extensions*, then **Add to Chrome** on any Chrome Web Store page. The puzzle button in the toolbar lists every extension (click one to open its popup); pin the ones you want to keep in the toolbar. Popups, badges and options pages work.
- **Volume mixer** (sliders icon at the bottom of the sidebar): per-tab volume from 0 to 300%, mute, reset. Scroll on a tab's speaker icon to adjust it, or right-click a tab → Volume.
- **Site info**: click the lock in the address bar for the connection and certificate, per-site permissions (camera, mic, location, notifications, clipboard, screen sharing), blocked trackers, cookies, and *Clear cookies and site data*.
- **Top toolbar** with back/forward/reload, an **address bar** you can click into (suggestions drop down from it), bookmark star, Shields, extension buttons, and window buttons. Drag empty space to move the window.
- **Bookmarks bar** under the address bar (Ctrl+Shift+B). Ctrl+D or the star bookmarks a page; drag a tab onto the bar to bookmark it; drag bookmarks to reorder, or onto a folder to move them inside; middle-click opens a bookmark in a background tab (or all of a folder's); right-click to edit or delete. Folders open as dropdowns with site icons, where middle-click also opens in a background tab and subfolders open on hover. Import straight from Chrome, Edge, Brave, Opera or Vivaldi on the same PC, or from any browser's bookmarks.html file.
- **Split view**: the split button next to reload puts two tabs side by side (or stacked). Pick a new tab or any open tab; drag the divider to resize (double-click it to even them out); click a page to make it the one the toolbar controls. Right-click a tab → *Open in split view* also works.
- **Wallpapers** (Settings → Appearance): 8 built-in, your own image, or your Windows desktop background. Shows behind the sidebar and toolbar and on the new tab page, with dim and blur sliders.
- **Force dark pages** (Settings → Appearance), the same Chromium feature Opera uses. The moon in the address bar turns it off for one site.
- **Passwords** (Settings → Passwords): encrypted with your Windows account, offers to save when you sign in, and suggests saved logins when you click a sign-in field. Import a CSV export from Chrome, Edge, Brave, Opera, Firefox, Bitwarden, 1Password, LastPass and others; export to CSV.
- **New tab page** with your most-visited sites (hover a tile and click × to remove it)
- **Taskbar menu**: right-click Drift's taskbar icon → *New window* or *New tab*
- **Downloads**: a notice over the page shows each download's progress live, then confirms it finished. A toolbar button (shown once you've downloaded something) has a progress ring while files download and a green dot until you've seen the finished file; click it for recent downloads (open, show in folder, cancel). A notice confirms each finished download with *Open* and *Show in folder*.
- **Session restore**, downloads panel, find on page, zoom, dark/light themes, 10 accent colors
- Site permissions (camera, mic, location, notifications) prompt you instead of being granted automatically

## Performance

- The window and uBlock Origin start in parallel; the first page waits until uBlock is ready, so it's filtered from its first request.
- Restored tabs stay unloaded until you open them, and background tabs are detached from the window so Chromium throttles them. **Sleep inactive tabs** (Settings) frees their memory entirely after a while.
- Hovering a bookmark, or highlighting a suggestion in the address bar, opens the connection early so the page starts sooner.
- The client-hints helper runs inside uBlock Origin's background page instead of its own process, and only sees page loads and Google's own requests.
- uBlock Origin learns which tab a request belongs to from a per-frame cache instead of asking Drift on every request.
- The sidebar only re-renders what changed, at most ~30 times a second; the saved-password helper reacts to clicks into fields instead of watching every page for changes (which cost CPU on busy sites like Twitch).
- `DRIFT_PERF=1 npm start` prints a startup timeline and per-process memory.

## Shortcuts

| Action | Keys |
|---|---|
| Command bar / new tab | Ctrl+T |
| New window | Ctrl+N |
| Bookmark page | Ctrl+D |
| Show/hide bookmarks bar | Ctrl+Shift+B |
| Edit address | Ctrl+L |
| Close tab / reopen closed tab | Ctrl+W / Ctrl+Shift+T |
| Next / previous tab | Ctrl+Tab / Ctrl+Shift+Tab |
| Jump to tab 1–9 | Ctrl+1 … Ctrl+9 |
| Find on page | Ctrl+F |
| Hide / show sidebar | Ctrl+Alt+S |
| Back / forward | Alt+← / Alt+→ (mouse side buttons work too) |
| Zoom | Ctrl+= / Ctrl+- / Ctrl+0 |
| Fullscreen | F11 |
| Developer tools | F12 |

## Known limitations

- **DRM video** (Netflix, Disney+, Spotify web player) won't play. Stock Electron doesn't ship Widevine. Switching to the castLabs Electron build fixes this.
- **Extensions** work through the `electron-chrome-extensions` library, which covers most but not all of Chrome's extension APIs. uBlock Origin is built in (a separately loaded copy is removed automatically). Extensions are told they were installed normally, as Chrome does for store installs, since some refuse to keep settings otherwise. Extensions that capture tab audio (volume mixers) won't work either, since that API isn't available; use the built-in volume mixer instead.
- **Google sign-in**: on accounts.google.com Drift shows the engine exactly as Electron ships it (no page patches); claiming to be Chrome there makes Google run Chrome-only checks an embedded engine fails. Elsewhere Drift identifies as Chrome at the engine's real version, plus the client-hint headers Electron leaves off (the `drift-hints` helper, which runs inside uBlock Origin). `extensions/drift-hints/identity.json` can report a newer version, but that's off by default: bot checks (reCAPTCHA, Cloudflare) compare the claim with the engine's real features and block sign-ins such as Letterboxd's.
- Passwords can't be imported directly from another browser's profile (Chrome encrypts them to itself); export a CSV from that browser first and import the file. Delete the CSV afterwards.

## Where data lives

`%APPDATA%\Drift` holds settings, history, bookmarks, the open-tab session, the cached ad-block lists, and `passwords.json` (encrypted with Windows DPAPI). `logs\favicons.log` records site icons that couldn't be loaded.

## Project layout

```
src/main.js          main process: window, tabs, shields, shortcuts, downloads
src/ui/              sidebar, command bar, find bar, settings (HTML/CSS/JS)
src/pages/newtab.html  new tab page
src/bookmarks.js     bookmarks store + import/export
src/passwords.js     encrypted password store + CSV import/export
src/wallpapers.js    built-in wallpapers
extensions/ublock/   bundled uBlock Origin (see DRIFT-CHANGES.txt for the three small patches)
scripts/patch-deps.js  fixes applied to electron-chrome-extensions after npm install
scripts/sync-hints.js  copies the client-hints helper into the bundled uBlock Origin
build/               app icon
```
