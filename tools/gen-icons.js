/* Generates the OpenFill "Page Fold" icons at 16/32/48/128 — zero deps.
 *
 * The artwork is the production mark from extension/icons/logo.svg. A tiny
 * signed-distance rasterizer keeps the generator dependency-free; 16 px uses a
 * simplified, thicker-check variant so the mark still reads in a toolbar. */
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
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}
function png(width, height, rgba) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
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

/* ---------- tiny SDF / gradient helpers ---------------------------------- */

const DESIGN = 128;
const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);

function sdRoundRect(x, y, rx, ry, w, h, r) {
  const qx = Math.abs(x - (rx + w / 2)) - (w / 2 - r);
  const qy = Math.abs(y - (ry + h / 2)) - (h / 2 - r);
  const ax = Math.max(qx, 0), ay = Math.max(qy, 0);
  return Math.hypot(ax, ay) + Math.min(Math.max(qx, qy), 0) - r;
}
function sdSegment(x, y, ax, ay, bx, by) {
  const pax = x - ax, pay = y - ay;
  const bax = bx - ax, bay = by - ay;
  const h = clamp01((pax * bax + pay * bay) / (bax * bax + bay * bay));
  return Math.hypot(pax - bax * h, pay - bay * h);
}
function inPolygon(x, y, pts) {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, yi] = pts[i], [xj, yj] = pts[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

// Shared color slot: layers write RGB here and return their alpha.
const C = [0, 0, 0];
function put(r, g, b, a) {
  C[0] = r; C[1] = g; C[2] = b;
  return a;
}
function ramp(stops, t) {
  t = clamp01(t);
  let i = 1;
  while (i < stops.length - 1 && t > stops[i][0]) i++;
  const [t0, c0] = stops[i - 1], [t1, c1] = stops[i];
  const k = t1 === t0 ? 0 : (t - t0) / (t1 - t0);
  return put(
    c0[0] + (c1[0] - c0[0]) * k,
    c0[1] + (c1[1] - c0[1]) * k,
    c0[2] + (c1[2] - c0[2]) * k,
    1
  );
}

const TILE_STOPS = [
  [0, [23, 42, 76]],
  [0.55, [15, 26, 48]],
  [1, [8, 14, 27]],
];
const PAPER_STOPS = [
  [0, [255, 255, 255]],
  [0.58, [238, 243, 251]],
  [1, [217, 227, 244]],
];
const FOLD_STOPS = [
  [0, [143, 240, 223]],
  [1, [53, 208, 186]],
];
const CHECK_STOPS = [
  [0, [53, 208, 186]],
  [1, [60, 116, 232]],
];

/* ---------- Page Fold geometry ------------------------------------------- */

function pageSpec(kind) {
  if (kind === "small") {
    return {
      x: 34, y: 18, w: 60, h: 92, r: 9,
      cut: 54, // top-right corner: x - y <= 54
      tintY: 999,
      paper: [34, 18, 60, 92],
      fold: [[72, 18], [94, 40], [82, 40], [76.5, 37.5], [72, 32]],
      foldBox: [72, 18, 22, 22],
      check: [[46, 82], [57, 100], [88, 70]],
      checkW: 10,
      checkBox: [46, 70, 42, 30],
      checkSolid: [47, 208, 186],
      lines: [],
      shadow: false,
    };
  }
  const checkW = kind === "medium" ? 9 : 7;
  return {
    x: 36, y: 22, w: 58, h: 84, r: 8,
    cut: 54,
    tintY: 86,
    paper: [36, 22, 58, 84],
    fold: [[76, 22], [94, 40], [82, 40], [77.76, 38.24], [76, 34]],
    foldBox: [76, 22, 18, 18],
    check: [[49, 88], [59, 98], [80, 77]],
    checkW,
    checkBox: [49, 77, 31, 21],
    lines: [
      [48, 50, 32, 5, 2.5, [183, 198, 223]],
      [48, 62, 24, 5, 2.5, [200, 212, 231]],
    ],
    shadow: true,
  };
}
function pageDist(x, y, p) {
  return Math.max(
    sdRoundRect(x, y, p.x, p.y, p.w, p.h, p.r),
    (x - y - p.cut) / Math.SQRT2
  );
}
function boxT(x, y, box) {
  const [bx, by, bw, bh] = box;
  return ((x - bx) / bw + (y - by) / bh) / 2;
}

/* ---------- layer stack -------------------------------------------------- */

/* Soft page shadow: a 128 px alpha mask blurred with three box passes, then
   bilinearly sampled. This matches the SVG feDropShadow closely without any
   image or canvas dependency. */
let SHADOW_MASK = null;
function boxBlur(src, n, r) {
  const tmp = new Float32Array(n * n);
  const out = new Float32Array(n * n);
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      let sum = 0, count = 0;
      for (let k = -r; k <= r; k++) {
        const xx = x + k;
        if (xx >= 0 && xx < n) { sum += src[y * n + xx]; count++; }
      }
      tmp[y * n + x] = sum / count;
    }
  }
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      let sum = 0, count = 0;
      for (let k = -r; k <= r; k++) {
        const yy = y + k;
        if (yy >= 0 && yy < n) { sum += tmp[yy * n + x]; count++; }
      }
      out[y * n + x] = sum / count;
    }
  }
  return out;
}
function shadowMask() {
  if (SHADOW_MASK) return SHADOW_MASK;
  const p = pageSpec("full");
  const n = DESIGN;
  let a = new Float32Array(n * n);
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      a[y * n + x] = pageDist(x + 0.5, y + 0.5 - 6, p) <= 0 ? 1 : 0;
    }
  }
  for (let pass = 0; pass < 3; pass++) a = boxBlur(a, n, 5);
  SHADOW_MASK = a;
  return a;
}
function sampleMask(mask, x, y) {
  const n = DESIGN;
  const fx = Math.min(n - 1, Math.max(0, x - 0.5));
  const fy = Math.min(n - 1, Math.max(0, y - 0.5));
  const x0 = Math.floor(fx), y0 = Math.floor(fy);
  const x1 = Math.min(n - 1, x0 + 1), y1 = Math.min(n - 1, y0 + 1);
  const tx = fx - x0, ty = fy - y0;
  return (
    (mask[y0 * n + x0] * (1 - tx) + mask[y0 * n + x1] * tx) * (1 - ty) +
    (mask[y1 * n + x0] * (1 - tx) + mask[y1 * n + x1] * tx) * ty
  );
}

function buildLayers(kind) {
  const p = pageSpec(kind);
  const layers = [];

  // Dark rounded tile.
  layers.push((x, y) => {
    if (sdRoundRect(x, y, 3, 3, 122, 122, 30) > 0) return 0;
    return ramp(TILE_STOPS, (((x - 3) / 122) + ((y - 3) / 122)) / 2);
  });

  if (kind !== "small") {
    // Top-left sheen.
    layers.push((x, y) => {
      if (sdRoundRect(x, y, 3, 3, 122, 122, 30) > 0) return 0;
      const gx = 3 + 0.28 * 122, gy = 3 + 0.12 * 122;
      const t = Math.hypot((x - gx) / (0.9 * 122), (y - gy) / (0.9 * 122));
      return t >= 1 ? 0 : put(255, 255, 255, 0.2 * (1 - t));
    });
    // Outer hairline.
    layers.push((x, y) => {
      const d = Math.abs(sdRoundRect(x, y, 3, 3, 122, 122, 30));
      return d <= 1 ? put(255, 255, 255, 0.18) : 0;
    });
    if (kind === "full") {
      // Inner inset line is only worth drawing at 48 px and up.
      layers.push((x, y) => {
        const d = Math.abs(sdRoundRect(x, y, 9, 9, 110, 110, 24));
        return d <= 0.5 ? put(255, 255, 255, 0.055) : 0;
      });
    }
    if (p.shadow) {
      const mask = shadowMask();
      layers.push((x, y) => {
        const alpha = sampleMask(mask, x, y) * 0.5;
        return alpha < 0.004 ? 0 : put(2, 6, 15, alpha);
      });
    }
  }

  // Paper.
  layers.push((x, y) => {
    if (pageDist(x, y, p) > 0) return 0;
    return ramp(PAPER_STOPS, boxT(x, y, p.paper));
  });

  // Teal wash at the bottom of the page.
  layers.push((x, y) => {
    if (y < p.tintY || pageDist(x, y, p) > 0) return 0;
    return put(53, 208, 186, 0.1);
  });

  // Folded corner.
  layers.push((x, y) => {
    if (!inPolygon(x, y, p.fold)) return 0;
    return ramp(FOLD_STOPS, boxT(x, y, p.foldBox));
  });

  // Document lines (omitted at 16 px).
  for (const [lx, ly, lw, lh, lr, col] of p.lines) {
    layers.push((x, y) => {
      if (sdRoundRect(x, y, lx, ly, lw, lh, lr) > 0) return 0;
      return put(col[0], col[1], col[2], 1);
    });
  }

  // Check mark.
  layers.push((x, y) => {
    const [a, b, c] = p.check;
    const d = Math.min(
      sdSegment(x, y, a[0], a[1], b[0], b[1]),
      sdSegment(x, y, b[0], b[1], c[0], c[1])
    );
    if (d > p.checkW / 2) return 0;
    if (p.checkSolid) return put(p.checkSolid[0], p.checkSolid[1], p.checkSolid[2], 1);
    return ramp(CHECK_STOPS, boxT(x, y, p.checkBox));
  });

  return layers;
}

function shade(layers, x, y) {
  let r = 0, g = 0, b = 0, a = 0;
  for (const layer of layers) {
    const sa = layer(x, y);
    if (!sa) continue;
    const na = sa + a * (1 - sa);
    const k = (a * (1 - sa)) / na;
    r = (C[0] * sa) / na + r * k;
    g = (C[1] * sa) / na + g * k;
    b = (C[2] * sa) / na + b * k;
    a = na;
  }
  return [r, g, b, a];
}

function makeIcon(size) {
  const kind = size <= 16 ? "small" : size <= 32 ? "medium" : "full";
  const layers = buildLayers(kind);
  const n = 4; // 4x4 supersampling
  const scale = DESIGN / size;
  return png(size, size, (px, py) => {
    let pr = 0, pg = 0, pb = 0, pa = 0;
    for (let sy = 0; sy < n; sy++) {
      for (let sx = 0; sx < n; sx++) {
        const x = (px + (sx + 0.5) / n) * scale;
        const y = (py + (sy + 0.5) / n) * scale;
        const [r, g, b, a] = shade(layers, x, y);
        pr += r * a; pg += g * a; pb += b * a; pa += a;
      }
    }
    if (pa <= 0) return [0, 0, 0, 0];
    const a = pa / (n * n);
    return [
      Math.round(pr / pa),
      Math.round(pg / pa),
      Math.round(pb / pa),
      Math.round(a * 255),
    ];
  });
}

const outDir = path.join(__dirname, "..", "extension", "icons");
fs.mkdirSync(outDir, { recursive: true });
for (const size of [16, 32, 48, 128]) {
  fs.writeFileSync(path.join(outDir, `${size}.png`), makeIcon(size));
  console.log("icon", size, "->", path.join(outDir, `${size}.png`));
}
