// TEST SYSTEM copy of the live sw.js (P's wish list item 6, build 35), so adding to the home screen can be tried here
// first. Its cache names start with bxt-test-shell-, so it never clears the live worker's files.
//
// Service worker for the tag scanner. It keeps only the app's own files (the "shell") so the app opens
// faster on a weak signal. It never stores register data: Apps Script calls go to script.google.com,
// which this worker does not touch, and anything that is not a plain GET of a file listed below is left alone.
//
// Pages and app code are fetched fresh from GitHub Pages every time while online, so a commit still
// reaches phones within about a minute. With no signal the app shows offline.html instead of opening,
// so a guard sees plainly that there is no internet rather than an app that cannot check any ป้าย.
// The office page (office/) is for computers, so this worker leaves it alone.
//
// Raise VERSION when you change the SHELL list or this file, so phones drop the old copies.
const VERSION = 'v1';
const CACHE = 'bxt-test-shell-' + VERSION;

const SHELL = [
  './',
  'index.html',
  'offline.html',
  'manifest.webmanifest',
  'config.js',
  'app/app.css', 'app/cast.js', 'app/icons.js', 'app/logic.js', 'app/main.js', 'app/runtime.js', 'app/view.js',
  'mock/gas-shim.js', 'mock/backend.js',
  'ds/tokens/base.css', 'ds/tokens/colors.css', 'ds/tokens/fonts.css', 'ds/tokens/spacing.css', 'ds/tokens/typography.css',
  'vendor/react-18.3.1.min.js', 'vendor/react-dom-18.3.1.min.js', 'vendor/htm-3.1.1.umd.js',
  'vendor/qrcode-generator-1.4.4.min.js', 'vendor/jsQR-1.4.0.js',
  'assets/brixton-logo.png', 'assets/icons/icon-192.png',
];

// Folders whose files never change under the same name (pinned libraries, fonts, artwork).
// These are served from the phone first and refreshed in the background.
const STATIC_DIRS = ['vendor/', 'ds/fonts/', 'assets/'];

// Never touched: the test office page is for computers.
const NEVER = ['office/'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('bxt-test-shell-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return; // Apps Script, Google Fonts and every other site go straight to the network.
  const scope = new URL(self.registration.scope);
  if (!url.pathname.startsWith(scope.pathname)) return;
  const path = url.pathname.slice(scope.pathname.length);
  if (NEVER.some((p) => path.startsWith(p))) return;

  if (req.mode === 'navigate') { e.respondWith(page(req)); return; }
  if (STATIC_DIRS.some((p) => path.startsWith(p))) { e.respondWith(staticFile(req, e)); return; }
  if (SHELL.includes(path)) { e.respondWith(fresh(req)); return; }
  // Anything else (the user guide and its pictures, for example) is not stored.
});

// Pages: always checked with GitHub Pages (no-cache), so the browser's own cache cannot open the app offline.
// Offline: the app page is replaced by offline.html, never by an old copy of the app.
async function page(req) {
  try {
    return await fetch(req.url, { cache: 'no-cache', credentials: 'same-origin' });
  } catch (err) {
    return (await caches.match('offline.html')) || Response.error();
  }
}

// App code and settings: network first so edits arrive at once, stored copy only if the network fails.
async function fresh(req) {
  const cache = await caches.open(CACHE);
  try {
    const res = await fetch(req, { cache: 'no-cache' });
    if (res.ok) cache.put(req, res.clone());
    return res;
  } catch (err) {
    const hit = await cache.match(req, { ignoreSearch: true });
    if (hit) return hit;
    throw err;
  }
}

// Libraries, fonts and pictures: stored copy first, then refresh it in the background.
async function staticFile(req, e) {
  const cache = await caches.open(CACHE);
  const hit = await cache.match(req, { ignoreSearch: true });
  const update = fetch(req).then((res) => { if (res.ok) cache.put(req, res.clone()); return res; });
  if (hit) { e.waitUntil(update.catch(() => {})); return hit; }
  return update;
}
