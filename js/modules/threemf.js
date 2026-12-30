// 3MF file from a binary STL (mm): a deflate-compressed zip of three XML parts.
// Vertices are shared between triangles, which keeps the file much smaller than the STL.
const te = new TextEncoder();
const MODEL_NS = 'http://schemas.microsoft.com/3dmanufacturing/core/2015/02';
const DECIMALS = 4;                       // mm; finer than any print or cut

const CRC_TABLE = Uint32Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
export function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

async function deflateRaw(bytes) {
  const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** Zip archive (deflated) of [name, bytes] pairs. */
async function zip(files) {
  const now = new Date();
  const time = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
  const date = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
  const parts = [], central = [];
  let offset = 0, centralSize = 0;
  for (const [name, data] of files) {
    const nameBytes = te.encode(name);
    const comp = await deflateRaw(data);
    const crc = crc32(data);
    const head = new DataView(new ArrayBuffer(30));
    head.setUint32(0, 0x04034b50, true);
    head.setUint16(4, 20, true);              // version needed
    head.setUint16(6, 0x0800, true);          // UTF-8 names
    head.setUint16(8, 8, true);               // deflate
    head.setUint16(10, time, true);
    head.setUint16(12, date, true);
    head.setUint32(14, crc, true);
    head.setUint32(18, comp.length, true);
    head.setUint32(22, data.length, true);
    head.setUint16(26, nameBytes.length, true);
    parts.push(new Uint8Array(head.buffer), nameBytes, comp);
    const dir = new DataView(new ArrayBuffer(46));
    dir.setUint32(0, 0x02014b50, true);
    dir.setUint16(4, 20, true);
    dir.setUint16(6, 20, true);
    dir.setUint16(8, 0x0800, true);
    dir.setUint16(10, 8, true);
    dir.setUint16(12, time, true);
    dir.setUint16(14, date, true);
    dir.setUint32(16, crc, true);
    dir.setUint32(20, comp.length, true);
    dir.setUint32(24, data.length, true);
    dir.setUint16(28, nameBytes.length, true);
    dir.setUint32(42, offset, true);
    central.push(new Uint8Array(dir.buffer), nameBytes);
    centralSize += 46 + nameBytes.length;
    offset += 30 + nameBytes.length + comp.length;
  }
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, files.length, true);
  end.setUint16(10, files.length, true);
  end.setUint32(12, centralSize, true);
  end.setUint32(16, offset, true);
  const all = [...parts, ...central, new Uint8Array(end.buffer)];
  const out = new Uint8Array(all.reduce((n, b) => n + b.length, 0));
  let at = 0;
  for (const b of all) { out.set(b, at); at += b.length; }
  return out;
}

const xmlNum = (v) => Number(v.toFixed(DECIMALS)).toString();

/** The 3MF file (Uint8Array) of a binary STL buffer in mm. */
export async function stlToThreeMF(stl) {
  const view = new DataView(stl);
  const count = view.getUint32(80, true);
  const index = new Map();
  const verts = [], tris = [];
  for (let t = 0; t < count; t++) {
    const tri = [];
    for (let k = 0; k < 3; k++) {
      const off = 84 + t * 50 + 12 + k * 12;
      const x = view.getFloat32(off, true), y = view.getFloat32(off + 4, true), z = view.getFloat32(off + 8, true);
      const key = `${x},${y},${z}`;
      let i = index.get(key);
      if (i === undefined) {
        i = verts.length;
        index.set(key, i);
        verts.push(`<vertex x="${xmlNum(x)}" y="${xmlNum(y)}" z="${xmlNum(z)}"/>`);
      }
      tri.push(i);
    }
    tris.push(`<triangle v1="${tri[0]}" v2="${tri[1]}" v3="${tri[2]}"/>`);
  }
  const model = `<?xml version="1.0" encoding="UTF-8"?>\n<model unit="millimeter" xml:lang="en-US" xmlns="${MODEL_NS}">`
    + `<resources><object id="1" type="model"><mesh>`
    + `<vertices>${verts.join('')}</vertices><triangles>${tris.join('')}</triangles>`
    + `</mesh></object></resources><build><item objectid="1"/></build></model>`;
  const contentTypes = '<?xml version="1.0" encoding="UTF-8"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
    + '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
    + '<Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/></Types>';
  const rels = '<?xml version="1.0" encoding="UTF-8"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
    + '<Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/></Relationships>';
  return zip([
    ['[Content_Types].xml', te.encode(contentTypes)],
    ['_rels/.rels', te.encode(rels)],
    ['3D/3dmodel.model', te.encode(model)]
  ]);
}
