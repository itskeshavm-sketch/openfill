/* Build a distributable OpenFill extension zip.
 *
 * The public build never contains API keys: extension/src/secrets.js is
 * replaced with a keyless stub so the manifest's content-script list stays
 * valid and first-run setup goes through the Options page (BYOK). Pass
 * --with-secrets only for a personal local build that will never be shared.
 *
 * Run:
 *   node tools/build-release.js
 *   node tools/build-release.js --out=dist
 *   node tools/build-release.js --with-secrets   # personal use only
 */
const fs = require("fs");
const path = require("path");
const zlib = require("zlib");
const crypto = require("crypto");

const root = path.join(__dirname, "..");
const extDir = path.join(root, "extension");
const args = process.argv.slice(2);
const withSecrets = args.includes("--with-secrets");
const outArg = (args.find((a) => a.startsWith("--out=")) || "").split("=")[1];
const outRoot = outArg ? path.resolve(outArg) : path.join(root, "dist");

const manifest = JSON.parse(fs.readFileSync(path.join(extDir, "manifest.json"), "utf8"));
const version = manifest.version;
const stageName = "openfill-" + version;
const stageDir = path.join(outRoot, stageName);
const zipPath = path.join(outRoot, stageName + ".zip");
const hashPath = zipPath + ".sha256";

const SECRET_RE = /\bsk_[A-Za-z0-9]{20,}\b/;
const SKIP_NAMES = new Set([".DS_Store", "Thumbs.db"]);
const SKIP_EXT = new Set([".map"]);

function walk(dir, rel, out) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const abs = path.join(dir, entry.name);
    const nextRel = rel ? rel + "/" + entry.name : entry.name;
    if (entry.isDirectory()) {
      if (entry.name === "node_modules" || entry.name === ".git") continue;
      walk(abs, nextRel, out);
    } else if (entry.isFile()) {
      if (SKIP_NAMES.has(entry.name)) continue;
      if (SKIP_EXT.has(path.extname(entry.name).toLowerCase())) continue;
      out.push({ rel: nextRel, abs });
    }
  }
  return out;
}

function stubSecrets() {
  return [
    "/* Public build: no pre-wired API keys.",
    " * Open OpenFill Settings and paste your own provider key (BYOK). */",
    "(function () {",
    '  var target = typeof self !== "undefined" ? self : typeof window !== "undefined" ? window : globalThis;',
    "  target.__OF_SECRETS = {};",
    "})();",
    "",
  ].join("\n");
}

function requiredFiles() {
  const required = new Set([
    "manifest.json",
    "popup.html",
    "popup.js",
    "options.html",
    "options.js",
    "dashboard.html",
    "dashboard.js",
  ]);
  for (const p of Object.values(manifest.icons || {})) required.add(p);
  if (manifest.background && manifest.background.service_worker) required.add(manifest.background.service_worker);
  if (manifest.action && manifest.action.default_popup) required.add(manifest.action.default_popup);
  if (manifest.options_page) required.add(manifest.options_page);
  for (const cs of manifest.content_scripts || []) {
    for (const p of cs.js || []) required.add(p);
    for (const p of cs.css || []) required.add(p);
  }
  for (const war of manifest.web_accessible_resources || []) {
    for (const p of war.resources || []) {
      if (!p.includes("*")) required.add(p);
    }
  }
  return required;
}

function crc32(buf) {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc ^= buf[i];
    for (let j = 0; j < 8; j++) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function dosStamp(d) {
  return {
    time: (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1),
    date: ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate(),
  };
}

// Minimal ZIP writer (deflate). Chrome and ziplite both read this layout.
function buildZip(entries) {
  const stamp = dosStamp(new Date());
  const locals = [];
  const central = [];
  let offset = 0;
  for (const entry of entries) {
    const name = Buffer.from(entry.name.replace(/\\/g, "/"), "utf8");
    const data = entry.data;
    const compressed = zlib.deflateRawSync(data, { level: 9 });
    const crc = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(8, 8);
    local.writeUInt16LE(stamp.time, 10);
    local.writeUInt16LE(stamp.date, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(0, 28);
    locals.push(local, name, compressed);

    const cen = Buffer.alloc(46);
    cen.writeUInt32LE(0x02014b50, 0);
    cen.writeUInt16LE(20, 4);
    cen.writeUInt16LE(20, 6);
    cen.writeUInt16LE(0x0800, 8);
    cen.writeUInt16LE(8, 10);
    cen.writeUInt16LE(stamp.time, 12);
    cen.writeUInt16LE(stamp.date, 14);
    cen.writeUInt32LE(crc, 16);
    cen.writeUInt32LE(compressed.length, 20);
    cen.writeUInt32LE(data.length, 24);
    cen.writeUInt16LE(name.length, 28);
    cen.writeUInt16LE(0, 30);
    cen.writeUInt16LE(0, 32);
    cen.writeUInt16LE(0, 34);
    cen.writeUInt16LE(0, 36);
    cen.writeUInt32LE(0, 38);
    cen.writeUInt32LE(offset, 42);
    central.push(cen, name);
    offset += local.length + name.length + compressed.length;
  }
  const centralBuf = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(0, 4);
  end.writeUInt16LE(0, 6);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(centralBuf.length, 12);
  end.writeUInt32LE(offset, 16);
  end.writeUInt16LE(0, 20);
  return Buffer.concat([...locals, centralBuf, end]);
}

function main() {
  if (!/^\d+\.\d+\.\d+$/.test(version)) {
    throw new Error("manifest version is not x.y.z: " + version);
  }
  fs.rmSync(stageDir, { recursive: true, force: true });
  fs.rmSync(zipPath, { force: true });
  fs.rmSync(hashPath, { force: true });
  fs.mkdirSync(stageDir, { recursive: true });

  const source = walk(extDir, "", []);
  const entries = [];
  const staged = new Set();
  let excludedSecrets = false;
  for (const file of source) {
    if (file.rel === "src/secrets.js") {
      if (withSecrets) {
        const data = fs.readFileSync(file.abs);
        entries.push({ name: file.rel, data });
        staged.add(file.rel);
      } else {
        const data = Buffer.from(stubSecrets(), "utf8");
        entries.push({ name: file.rel, data });
        staged.add(file.rel);
        excludedSecrets = true;
      }
      continue;
    }
    const data = fs.readFileSync(file.abs);
    entries.push({ name: file.rel, data });
    staged.add(file.rel);
  }
  if (!staged.has("src/secrets.js")) {
    // A public build still needs the stub because manifest content_scripts
    // lists src/secrets.js; without the file Chrome refuses to load the script.
    entries.push({ name: "src/secrets.js", data: Buffer.from(stubSecrets(), "utf8") });
    staged.add("src/secrets.js");
    excludedSecrets = true;
  }

  const missing = [...requiredFiles()].filter((p) => !staged.has(p));
  if (missing.length) throw new Error("release is missing required files: " + missing.join(", "));

  const leaked = [];
  for (const entry of entries) {
    if (withSecrets && entry.name === "src/secrets.js") continue;
    if (!/\.(?:js|html|json|css|txt|md)$/i.test(entry.name)) continue;
    if (SECRET_RE.test(entry.data.toString("utf8"))) leaked.push(entry.name);
  }
  if (leaked.length) {
    throw new Error(
      "API key pattern found in release files: " + leaked.join(", ") +
      ". Rebuild without --with-secrets, or remove the key before packaging."
    );
  }

  for (const entry of entries) {
    const dest = path.join(stageDir, entry.name);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, entry.data);
  }

  const zip = buildZip(entries);
  fs.writeFileSync(zipPath, zip);
  const hash = crypto.createHash("sha256").update(zip).digest("hex");
  fs.writeFileSync(hashPath, hash + "  " + path.basename(zipPath) + "\n");

  const kb = (zip.length / 1024).toFixed(1);
  console.log("OpenFill " + version + " release");
  console.log("  files:   " + entries.length);
  console.log("  folder:  " + stageDir);
  console.log("  zip:     " + zipPath + " (" + kb + " KB)");
  console.log("  sha256:  " + hash);
  console.log("  keys:    " + (excludedSecrets ? "excluded (BYOK stub)" : "INCLUDED — personal build, do not share"));
  if (!excludedSecrets) {
    console.log("  WARNING: this zip contains src/secrets.js with live keys.");
  }
}

try {
  main();
} catch (err) {
  console.error("release build failed: " + err.message);
  process.exitCode = 1;
}
