/* Scrub real personal data out of the working tree.
 *
 * Test fixtures need realistic-looking profiles, but a real person's name,
 * email, phone or employer must never live in the repository. The replacement
 * table names those real values, so it is NOT committed: it lives in
 * `tools/pii-map.local.json` (gitignored). Without that file this script is a
 * no-op and says so.
 *
 * Map format:
 *   {
 *     "replace": [["real value", "fictional value"], ...],
 *     "rename":  [["tools/old-name.json", "tools/new-name.json"], ...]
 *   }
 * Longer, more specific keys must come first so a short key cannot clobber
 * part of a longer one.
 *
 * Run: node tools/scrub-pii.js            (rewrite the working tree)
 *      node tools/scrub-pii.js --check    (report only, exit 1 if dirty)
 */
const fs = require("fs");
const path = require("path");

const root = path.join(__dirname, "..");
const checkOnly = process.argv.includes("--check");
const MAP_FILE = path.join(__dirname, "pii-map.local.json");

/* The scrubber itself and the binary PDF are handled outside this pass: the
 * scrubber holds no literals any more, and the PDF's text is compressed. The
 * local map is skipped because it is the source of the literals. */
const SKIP_NAMES = new Set([".DS_Store", "Thumbs.db", "sample-resume.pdf", "scrub-pii.js", "pii-map.local.json"]);
const SKIP_DIRS = new Set([".git", "node_modules", "dist"]);
const TEXT_EXT = new Set([".js", ".json", ".html", ".css", ".txt", ".md", ".xml", ".yml", ".yaml", ".doc"]);

function loadMap() {
  if (!fs.existsSync(MAP_FILE)) return null;
  const raw = JSON.parse(fs.readFileSync(MAP_FILE, "utf8"));
  const replace = Array.isArray(raw.replace) ? raw.replace.filter((p) => Array.isArray(p) && p[0]) : [];
  const rename = Array.isArray(raw.rename) ? raw.rename.filter((p) => Array.isArray(p) && p[0] && p[1]) : [];
  return { replace, rename };
}

function trackedFiles() {
  const out = [];
  const walk = (dir, rel) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (SKIP_NAMES.has(entry.name)) continue;
      const abs = path.join(dir, entry.name);
      const nextRel = rel ? rel + "/" + entry.name : entry.name;
      if (entry.isDirectory()) {
        if (!SKIP_DIRS.has(entry.name)) walk(abs, nextRel);
      } else {
        out.push({ abs, rel: nextRel });
      }
    }
  };
  walk(root, "");
  return out;
}

function scrubText(text, replace) {
  let out = text;
  for (const [from, to] of replace) out = out.split(from).join(to);
  return out;
}

function main() {
  const map = loadMap();
  if (!map) {
    console.log("No local PII map at tools/pii-map.local.json - nothing to scrub.");
    console.log("That file is gitignored on purpose: it names the real identities.");
    return;
  }

  let changed = 0;
  const changedFiles = [];

  for (const f of trackedFiles()) {
    if (!TEXT_EXT.has(path.extname(f.abs).toLowerCase())) continue;
    let text;
    try {
      text = fs.readFileSync(f.abs, "utf8");
    } catch {
      continue;
    }
    const next = scrubText(text, map.replace);
    if (next !== text) {
      changed++;
      changedFiles.push(f.rel);
      if (!checkOnly) fs.writeFileSync(f.abs, next, "utf8");
    }
  }

  if (!checkOnly) {
    for (const [from, to] of map.rename) {
      const src = path.join(root, from);
      const dst = path.join(root, to);
      if (!fs.existsSync(src)) continue;
      if (fs.existsSync(dst)) fs.rmSync(dst, { force: true });
      fs.renameSync(src, dst);
      console.log("renamed " + from + " -> " + to);
    }
  }

  console.log((checkOnly ? "CHECK: " : "SCRUBBED: ") + changed + " file(s) changed");
  for (const c of changedFiles) console.log("  " + c);

  if (checkOnly && changed) process.exitCode = 1;
}

main();
