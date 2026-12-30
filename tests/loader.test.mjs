// The loading screen's file list (index.html) must match the files the app loads.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

const root = new URL('../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');
const list = (dir, ext) => readdirSync(new URL(dir, root), { recursive: true })
  .filter((f) => f.endsWith(ext)).map((f) => `${dir}/${f}`);

const html = read('index.html');
const listed = /var FILES = \[([\s\S]*?)\];/.exec(html)[1].match(/[^'\s,]+(?=')/g);
const version = /three@([\d.]+)\//.exec(html)[1];
const map = JSON.parse(/<script type="importmap">([\s\S]*?)<\/script>/.exec(html)[1]).imports;

test('loader lists every app file', () => {
  const real = [...list('js', '.js'), ...list('config', '.json'), ...list('css', '.css')];
  assert.deepEqual(listed.filter((f) => !f.startsWith('three@')).sort(), real.sort());
});

test('loader lists the three.js files the app imports', () => {
  const used = list('js', '.js').flatMap((f) => [...read(f).matchAll(/from '(three[^']*)'/g)].map((m) => m[1]));
  for (const name of new Set(used)) {
    const url = map[name] ?? name.replace('three/addons/', map['three/addons/']);
    assert.ok(listed.includes(url.slice(url.indexOf(`three@${version}/`))), `${name} is not listed`);
  }
});
