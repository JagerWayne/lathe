// The loading screen's file list (index.html) must match the files the app loads.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

const root = new URL('../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');
// readdir gives backslashes on Windows; the loader list uses forward slashes
const list = (dir, ext) => readdirSync(new URL(dir, root), { recursive: true })
  .map((f) => f.replace(/\\/g, '/')).filter((f) => f.endsWith(ext)).map((f) => `${dir}/${f}`);

const html = read('index.html');
const listed = /var FILES = \[([\s\S]*?)\];/.exec(html)[1].match(/[^'\s,]+(?=')/g);
const map = JSON.parse(/<script type="importmap">([\s\S]*?)<\/script>/.exec(html)[1]).imports;

test('loader lists every app file', () => {
  const real = [...list('js', '.js'), ...list('config', '.json'), ...list('css', '.css')];
  assert.deepEqual(listed.filter((f) => !f.startsWith('vendor/')).sort(), real.sort());
});

test('loader lists the three.js files the app imports', () => {
  const used = list('js', '.js').flatMap((f) => [...read(f).matchAll(/from '(three[^']*)'/g)].map((m) => m[1]));
  for (const name of new Set(used)) {
    const url = map[name] ?? name.replace('three/addons/', map['three/addons/']);
    assert.ok(listed.includes(url.replace('./', '')), `${name} is not listed`);
  }
});

test('listed files exist and nothing is loaded from another host', () => {
  for (const file of listed) read(file);
  for (const url of Object.values(map)) assert.ok(url.startsWith('./vendor/'), url);
});

// uBlock Origin's default lists block these names on github.io, which stops the whole app
test('no file name that ad blockers block', () => {
  for (const file of listed) assert.doesNotMatch(file, /\/(fullscreen|fulls|esc|flscn)\.js$/);
});
