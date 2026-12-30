// sw.js: what gets cached for a version, and that a half-deployed release is refused.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const root = new URL('../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');
const listed = /var FILES = \[([\s\S]*?)\];/.exec(read('index.html'))[1].match(/[^'\s,]+(?=')/g);
const base = 'https://example.test/lathe/';

// Runs the worker's install and activate steps with a fake service worker global
function runWorker({ version = '0.11', served = '0.11', caches: stored = {} } = {}) {
  const listeners = {};
  const opened = {};
  const deleted = [];
  const names = Object.keys(stored);
  const files = { 'index.html': read('index.html'), 'manifest.webmanifest': read('manifest.webmanifest') };
  files['config/version.json'] = JSON.stringify({ version: served });
  const self = {
    location: new URL(`sw.js?v=${version}`, base).href,
    addEventListener: (type, fn) => { listeners[type] = fn; },
    skipWaiting() {},
    clients: { claim: async () => {} },
  };
  const fakeCaches = {
    keys: async () => names,
    delete: async (n) => deleted.push(n),
    open: async (n) => (opened[n] ??= { added: [], addAll: async (reqs) => { opened[n].added = reqs.map((r) => r.url); } }),
  };
  const context = {
    self, caches: fakeCaches, Request, URL,
    fetch: async (req) => {
      const path = req.url.slice(base.length);
      if (!(path in files)) return { ok: false, status: 404 };
      const body = files[path];
      return { ok: true, text: async () => body, json: async () => JSON.parse(body) };
    },
  };
  vm.runInNewContext(read('sw.js'), context);
  return { listeners, opened, deleted, self };
}

test('precaches the loader files, the page, the manifest and its icons, relative to the app', async () => {
  const { listeners, opened } = runWorker({ version: '0.11' });
  let pending;
  listeners.install({ waitUntil: (p) => { pending = p; } });
  await pending;
  const added = opened['lathe-0.11'].added;
  const expected = [base, base + 'index.html', base + 'manifest.webmanifest',
    base + 'app-icon.svg', base + 'app-icon-192.png', base + 'app-icon-512.png',
    ...listed.map((f) => base + f)];
  assert.deepEqual([...added].sort(), [...expected].sort());
});

test('refuses to install when config/version.json differs from the version it was registered for', async () => {
  const { listeners } = runWorker({ version: '0.11', served: '0.12' });
  let pending;
  listeners.install({ waitUntil: (p) => { pending = p; } });
  await assert.rejects(pending, /version\.json changed/);
});

test('activate deletes only older lathe caches', async () => {
  const { listeners, deleted } = runWorker({ version: '0.11', caches: { 'lathe-0.10': 1, 'lathe-0.11': 1, other: 1 } });
  let pending;
  listeners.activate({ waitUntil: (p) => { pending = p; } });
  await pending;
  assert.deepEqual(deleted, ['lathe-0.10']);
});
