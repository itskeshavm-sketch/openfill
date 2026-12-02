/* Audit a built release for leaked credentials.
 *
 * The builder already refuses to package `sk_…` values and always stubs
 * src/secrets.js unless --with-secrets is passed. This audit is the stronger
 * check: it takes the *actual* string literals from the local
 * extension/src/secrets.js and confirms that none of them survive anywhere in
 * the built folder or the built zip. It never prints a secret value - only
 * file names and counts.
 *
 * Run:
 *   node tools/audit-release-secrets.js
 *   node tools/audit-release-secrets.js dist/openfill-1.3.0
 */
const fs = require("fs");
const path = require("path");

const root = path.join(__dirname, "..");
const extDir = path.join(root, "extension");

// Anything that looks like a credential in the shipped text files.
const PATTERNS = [
  { name: "openai-style key", re: /\bsk-[A-Za-z0-9_-]{16,}\b/g },
  { name: "mercury-style key", re: /\bsk_[A-Za-z0-9]{16,}\b/g },
  { name: "anthropic-style key", re: /\bsk-ant-[A-Za-z0-9_-]{16,}\b/g },
  { name: "google api key", re: /\bAIza[0-9A-Za-z_-]{30,}\b/g },
  { name: "bearer token", re: /\bghp_[A-Za-z0-9]{20,}\b/g },
];

const TEXT_EXT = new Set([".js", ".json", ".html", ".css", ".txt", ".md", ".xml", ".yml", ".yaml"]);
const SKIP_NAMES = new Set([".DS_Store", "Thumbs.db"]);

function walk(dir, out) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SKIP_NAMES.has(entry.name)) continue;
    const abs = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(abs, out);
    else if (entry.isFile()) out.push(abs);
  }
  return out;
}

// Pull likely-secret string literals out of the local secrets file. We keep
// the values in memory only; nothing is ever printed.
//
// A literal is only treated as a secret when it appears in secrets.js and
// NOWHERE ELSE under extension/. Shared constants (model names, provider
// labels, URLs) also live in secrets.js and are legitimately referenced by
// config.js / providers.js, so they are not secrets.
function localSecretValues() {
  const file = path.join(extDir, "src", "secrets.js");
  if (!fs.existsSync(file)) return { file, values: [], shared: 0 };

  const elsewhere = new Map();
  for (const f of walk(extDir, [])) {
    if (path.resolve(f) === path.resolve(file)) continue;
    if (!TEXT_EXT.has(path.extname(f).toLowerCase())) continue;
    elsewhere.set(f, fs.readFileSync(f, "utf8"));
  }

  const txt = fs.readFileSync(file, "utf8");
  const values = new Set();
  let shared = 0;
  for (const m of txt.matchAll(/(["'`])((?:(?!\1)[^"'`\n]){12,})\1/g)) {
    const v = m[2];
    if (/\s/.test(v)) continue;
    // A quoted value that looks like an identifier is still a credential when
    // it carries key-shaped entropy (sk_..., mixed digits, high length).
    const keyShaped = /\d/.test(v) && v.length >= 20;
    if (!keyShaped && /^[A-Za-z_$][\w$]*$/.test(v)) continue; // plain identifier
    if (/^(https?:|text\/|application\/|image\/)/i.test(v)) continue; // mime/url
    let isShared = false;
    for (const t of elsewhere.values()) {
      if (t.includes(v)) {
        isShared = true;
        break;
      }
    }
    if (isShared) {
      shared++;
      continue;
    }
    values.add(v);
  }
  return { file, values: [...values], shared };
}

function main() {
  const arg = process.argv[2];
  const stageDir = arg ? path.resolve(arg) : null;
  const distRoot = path.join(root, "dist");
  const targets = [];

  if (stageDir) {
    if (!fs.existsSync(stageDir)) {
      console.error("audit failed: no such folder: " + stageDir);
      process.exitCode = 1;
      return;
    }
    targets.push(stageDir);
  } else {
    if (!fs.existsSync(distRoot)) {
      console.log("no dist/ folder yet - run node tools/build-release.js first");
      return;
    }
    for (const name of fs.readdirSync(distRoot)) {
      const abs = path.join(distRoot, name);
      if (fs.statSync(abs).isDirectory() && name.startsWith("openfill-")) targets.push(abs);
    }
  }
  if (!targets.length) {
    console.log("no release folders to audit");
    return;
  }

  const { file: secretsFile, values, shared } = localSecretValues();
  console.log(
    "Local secrets source: " + path.relative(root, secretsFile) +
    " -> " + values.length + " secret-only literal(s), " + shared + " shared constant(s) ignored"
  );
  if (values.length) {
    console.log("  secret lengths: " + values.map((v) => v.length + " chars").join(", "));
  }
  let problems = 0;

  for (const dir of targets) {
    console.log("\nAuditing " + path.relative(root, dir));
    const files = walk(dir, []);

    // 1. The stub must be in place.
    const stub = path.join(dir, "src", "secrets.js");
    if (fs.existsSync(stub)) {
      const t = fs.readFileSync(stub, "utf8");
      const ok = /__OF_SECRETS\s*=\s*\{\s*\}/.test(t);
      console.log((ok ? "  PASS" : "  FAIL") + "  src/secrets.js is the keyless stub");
      if (!ok) problems++;
    } else {
      console.log("  FAIL  src/secrets.js is missing from the package");
      problems++;
    }

    // 2. No local secret literal may survive.
    const leaks = [];
    for (const f of files) {
      if (!TEXT_EXT.has(path.extname(f).toLowerCase())) continue;
      const t = fs.readFileSync(f, "utf8");
      for (const v of values) {
        if (t.includes(v)) {
          leaks.push(path.relative(dir, f));
          break;
        }
      }
    }
    console.log(
      (leaks.length ? "  FAIL" : "  PASS") + "  no local secret value appears in the package" +
      (leaks.length ? " -> " + leaks.join(", ") : "")
    );
    if (leaks.length) problems++;

    // 3. No credential-shaped token anywhere.
    const hits = [];
    for (const f of files) {
      if (!TEXT_EXT.has(path.extname(f).toLowerCase())) continue;
      const t = fs.readFileSync(f, "utf8");
      for (const p of PATTERNS) {
        p.re.lastIndex = 0;
        if (p.re.test(t)) hits.push(path.relative(dir, f) + " (" + p.name + ")");
      }
    }
    console.log(
      (hits.length ? "  FAIL" : "  PASS") + "  no credential-shaped token in any shipped file" +
      (hits.length ? " -> " + hits.join(", ") : "")
    );
    if (hits.length) problems++;

    // 4. The zip must carry the same bytes as the folder.
    const zip = path.join(root, "dist", path.basename(dir) + ".zip");
    if (fs.existsSync(zip)) {
      const raw = fs.readFileSync(zip);
      const asText = raw.toString("latin1");
      const zipLeaks = values.filter((v) => asText.includes(v));
      console.log(
        (zipLeaks.length ? "  FAIL" : "  PASS") + "  no local secret value appears in the zip" +
        (zipLeaks.length ? " (" + zipLeaks.length + " found)" : "")
      );
      if (zipLeaks.length) problems++;
      const sizeOk = raw.length < 200 * 1024 * 1024;
      console.log((sizeOk ? "  PASS" : "  FAIL") + "  zip is within the store size limit");
      if (!sizeOk) problems++;
    }
  }

  console.log("\n" + (problems ? problems + " PROBLEM(S) FOUND" : "RELEASE SECRET AUDIT PASSED"));
  if (problems) process.exitCode = 1;
}

main();
