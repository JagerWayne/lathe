// 3MF export: a valid zip with the three parts, and the same closed mesh as the STL.
import test from 'node:test';
import assert from 'node:assert/strict';
import { inflateRawSync, crc32 } from 'node:zlib';
import { buildSTL } from '../js/modules/export.js';
import { stlToThreeMF } from '../js/modules/threemf.js';

const N = 201, L = 6;                                   // cm
const outer = Array.from({ length: N }, (_, i) => (i / (N - 1) < 0.5 ? 1.5 : 1.0));
const stl = buildSTL(outer, null, L, 48);

/** Reads the zip's central directory: name -> inflated bytes, checking every CRC and size. */
function unzip(bytes) {
  const b = Buffer.from(bytes);
  const eocd = b.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  assert.ok(eocd >= 0, 'end of central directory');
  const count = b.readUInt16LE(eocd + 10);
  let p = b.readUInt32LE(eocd + 16);
  const files = {};
  for (let k = 0; k < count; k++) {
    assert.equal(b.readUInt32LE(p), 0x02014b50, 'central entry');
    const method = b.readUInt16LE(p + 10), crc = b.readUInt32LE(p + 16);
    const csize = b.readUInt32LE(p + 20), usize = b.readUInt32LE(p + 24);
    const nlen = b.readUInt16LE(p + 28), local = b.readUInt32LE(p + 42);
    const name = b.toString('utf8', p + 46, p + 46 + nlen);
    assert.equal(b.readUInt32LE(local), 0x04034b50, `local header of ${name}`);
    const start = local + 30 + b.readUInt16LE(local + 26) + b.readUInt16LE(local + 28);
    const data = inflateRawSync(b.subarray(start, start + csize));
    assert.equal(method, 8, `${name} is deflated`);
    assert.equal(data.length, usize, `${name} size`);
    assert.equal(crc32(data) >>> 0, crc >>> 0, `${name} CRC`);
    files[name] = data.toString('utf8');
    p += 46 + nlen;
  }
  return files;
}

/** Triangles as index triples; a closed, consistently oriented mesh has every directed edge paired. */
function assertClosed(triangles) {
  const seen = new Map();
  for (const [a, b, c] of triangles) {
    for (const [u, v] of [[a, b], [b, c], [c, a]]) {
      const key = `${u}>${v}`;
      seen.set(key, (seen.get(key) ?? 0) + 1);
    }
  }
  for (const [key, n] of seen) {
    const [u, v] = key.split('>');
    assert.equal(n, 1, `edge ${key} used ${n} times`);
    assert.equal(seen.get(`${v}>${u}`), 1, `edge ${key} has no partner`);
  }
}

test('3MF is a valid zip with the three required parts', async () => {
  const files = unzip(await stlToThreeMF(stl));
  assert.deepEqual(Object.keys(files).sort(), ['3D/3dmodel.model', '[Content_Types].xml', '_rels/.rels']);
  assert.match(files['3D/3dmodel.model'], /<model unit="millimeter"/);
  assert.match(files['_rels/.rels'], /Target="\/3D\/3dmodel\.model"/);
  assert.match(files['[Content_Types].xml'], /3dmanufacturing-3dmodel\+xml/);
});

test('3MF mesh has the STL triangles, shared vertices and valid indices', async () => {
  const model = unzip(await stlToThreeMF(stl))['3D/3dmodel.model'];
  const verts = [...model.matchAll(/<vertex x="([^"]+)" y="([^"]+)" z="([^"]+)"\/>/g)].map((m) => m.slice(1).map(Number));
  const tris = [...model.matchAll(/<triangle v1="(\d+)" v2="(\d+)" v3="(\d+)"\/>/g)].map((m) => m.slice(1).map(Number));
  const stlCount = new DataView(stl.buffer ?? stl).getUint32(80, true);
  assert.equal(tris.length, stlCount);
  assert.ok(verts.length < stlCount * 3, 'vertices are shared');
  for (const t of tris) for (const i of t) assert.ok(i >= 0 && i < verts.length, `index ${i}`);
  assertClosed(tris);
});

test('3MF is smaller than the STL it came from', async () => {
  assert.ok((await stlToThreeMF(stl)).length < stl.byteLength);
});
