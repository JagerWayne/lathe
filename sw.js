// Offline use. Registered as sw.js?v=<version from config/version.json> by js/ui/offline.js,
// so every release gets its own cache and an old build is never mixed with a new one.
// The file list is the loader's FILES list in index.html, read here so nothing is listed twice.
const VERSION = new URL(self.location).searchParams.get('v');
const CACHE = 'lathe-' + VERSION;

async function get(path, init) {
  const r = await fetch(new Request(new URL(path, self.location), init));
  if (!r.ok) throw new Error(path + ' HTTP ' + r.status);
  return r;
}

async function precache() {
  const page = await (await get('index.html', { cache: 'reload' })).text();
  const files = /var FILES = \[([\s\S]*?)\];/.exec(page)[1].match(/[^'\s,]+(?=')/g);
  const manifest = await (await get('manifest.webmanifest', { cache: 'reload' })).json();
  const version = (await (await get('config/version.json', { cache: 'reload' })).json()).version;
  if (String(version) !== VERSION) throw new Error('version.json changed during install');
  const urls = ['./', 'index.html', 'manifest.webmanifest', ...(manifest.icons || []).map((i) => i.src), ...files];
  const cache = await caches.open(CACHE);
  await cache.addAll(urls.map((u) => new Request(new URL(u, self.location), { cache: 'reload' })));
}

self.addEventListener('install', (e) => e.waitUntil(precache()));   // waits: the page offers a reload

self.addEventListener('activate', (e) => e.waitUntil((async () => {
  for (const name of await caches.keys()) if (name.startsWith('lathe-') && name !== CACHE) await caches.delete(name);
  await self.clients.claim();
})()));

self.addEventListener('message', (e) => { if (e.data === 'skip-waiting') self.skipWaiting(); });

self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET') return;
  const url = new URL(e.request.url);
  if (url.origin !== self.location.origin) return;
  // Only the update check (?latest) goes to the network: the app's own settings come from this
  // build's cache, so it never shows the next release's number over old code
  if (url.pathname.endsWith('/config/version.json') && url.searchParams.has('latest')) {
    e.respondWith(fetch(e.request).catch(() => caches.match(e.request, { ignoreSearch: true })));
    return;
  }
  e.respondWith(caches.open(CACHE)
    .then((c) => c.match(e.request, { ignoreSearch: true }))
    .then((hit) => hit || fetch(e.request)));
});
