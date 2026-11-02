/* Generates extension icons (simple "F" on blue rounded square) — zero deps. */
const fs = require("fs"), path = require("path"), zlib = require("zlib");

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32LE(data.length);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32LE(crc32(body));
  return Buffer.concat([len, body, crc]);
}
function png(width, height, rgba) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32LE(width, 0);
  ihdr.writeUInt32LE(height, 4);
  ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  const raw = Buffer.alloc(height * (width * 4 + 1));
  for (let y = 0; y < height; y++) {
    raw[y * (width * 4 + 1)] = 0;
    for (let x = 0; x < width; x++) {
      const [r, g, b, a] = rgba(x, y, width, height);
      const o = y * (width * 4 + 1) + 1 + x * 4;
      raw[o] = r; raw[o + 1] = g; raw[o + 2] = b; raw[o + 3] = a;
    }
  }
  return Buffer.concat([
    sig,
    chunk("IHDR", ihdr),
    chunk("IDAT", zlib.deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

// "F" pixel mask (11 rows x 8 cols)
const F_MASK = [
  "11111111",
  "11111111",
  "11100000",
  "11000000",
  "11111110",
  "11111110",
  "11000000",
  "11000000",
  "11000000",
  "11000000",
  "11000000",
];

function makeIcon(size) {
  const s = size / 16; // base design at 16
  const corner = 2 * s;
  return png(size, size, (x, y) => {
    // rounded square mask
    const inRect = (() => {
      const gx = x + 0.5, gy = y + 0.5;
      const cs = corner;
      const w = size, h = size;
      let dx = 0, dy = 0;
      if (gx < cs && gy < cs) { dx = cs - gx; dy = cs - gy; }
      else if (gx > w - cs && gy < cs) { dx = gx - (w - cs); dy = cs - gy; }
      else if (gx < cs && gy > h - cs) { dx = cs - gx; dy = gy - (h - cs); }
      else if (gx > w - cs && gy > h - cs) { dx = gx - (w - cs); dy = gy - (h - cs); }
      return dx * dx + dy * dy <= cs * cs + 0.5;
    })();
    if (!inRect) return [0, 0, 0, 0];
    // letter area: centered block ~10px wide x 12px tall at 16 base
    const letterW = 9 * s, letterH = 12 * s;
    const lx = x - (size - letterW) / 2, ly = y - (size - letterH) / 2;
    if (lx >= 0 && ly >= 0 && lx < letterW && ly < letterH) {
      const col = Math.min(7, Math.floor((lx / letterW) * 8));
      const row = Math.min(10, Math.floor((ly / letterH) * 11));
      if (F_MASK[row] && F_MASK[row][col] === "1") return [255, 255, 255, 235];
    }
    return [37, 99, 235, 255]; // #2563eb
  });
}

const outDir = path.join(__dirname, "..", "extension", "icons");
fs.mkdirSync(outDir, { recursive: true });
for (const size of [16, 32, 48, 128]) {
  fs.writeFileSync(path.join(outDir, `${size}.png`), makeIcon(size));
  console.log("icon", size, "->", path.join(outDir, `${size}.png`));
}
