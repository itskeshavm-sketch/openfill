/* Verify the public release build: manifest at zip root, every referenced
 * file present, no API keys, and the SHA-256 sidecar matches. Also checks that
 * --with-secrets is opt-in and clearly separate from the public build.
 *
 * Run: node tools/test-release.js
 */
const { execFileSync } = require("child_process");
const crypto = require("crypto");
const fs = require("fs");
const os = require("os");
const path = require("path");
const ziplite = require("../extension/src/zipLite.js");

const root = path.join(__dirname, "..");
const build = path.join(__dirname, "build-release.js");
const manifest = JSON.parse(fs.readFileSync(path.join(root, "extension", "manifest.json"), "utf8"));
const SECRET_RE = /\bsk_[A-Za-z0-9]{20,}\b/;

let checks = 0;
let failures = 0;
function check(name, ok, detail) {
  checks++;
  if (ok) {
    console.log("PASS  " + name);
  } else {
    failures++;
    console.log("FAIL  " + name + (detail ? " — " + detail : ""));
  }
}

function buildInto(dir, extra = []) {
  execFileSync(process.execPath, [build, "--out=" + dir, ...extra], { stdio: "pipe" });
  const zipPath = path.join(dir, "openfill-" + manifest.version + ".zip");
  const zip = fs.readFileSync(zipPath);
  const files = ziplite.unzip(zip);
  return { zipPath, zip, files };
}

function textOf(files, name) {
  const data = files.get(name);
  return data ? Buffer.from(data).toString("utf8") : "";
}

const tmpPublic = fs.mkdtempSync(path.join(os.tmpdir(), "openfill-release-public-"));
const tmpPrivate = fs.mkdtempSync(path.join(os.tmpdir(), "openfill-release-private-"));
try {
  const pub = buildInto(tmpPublic);
  const names = [...pub.files.keys()];

  check("zip contains manifest at root", pub.files.has("manifest.json"));
  check("zip does not nest an extension/ folder", !names.some((n) => n.startsWith("extension/")));
  check("zip does not contain docs/", !names.some((n) => n.startsWith("docs/")));
  check("zip does not contain tools/", !names.some((n) => n.startsWith("tools/")));
  check("zip does not contain .git/", !names.some((n) => n.startsWith(".git/")));
  check("zip does not contain source maps", !names.some((n) => n.endsWith(".map")));
  check("secrets stub is present", pub.files.has("src/secrets.js"));

  const stub = textOf(pub.files, "src/secrets.js");
  check("public secrets stub has no key", !SECRET_RE.test(stub));
  check("public secrets stub defines an empty object", /__OF_SECRETS\s*=\s*\{\s*\}/.test(stub));

  for (const cs of manifest.content_scripts || []) {
    for (const p of cs.js || []) check("content script present: " + p, pub.files.has(p));
    for (const p of cs.css || []) check("content style present: " + p, pub.files.has(p));
  }
  check("background worker present", pub.files.has(manifest.background.service_worker));
  check("popup present", pub.files.has(manifest.action.default_popup));
  check("options page present", pub.files.has(manifest.options_page));
  check("built-in self-test is packaged", pub.files.has("selftest.html") && pub.files.has("selftest.js"));
  check("demo application is packaged", pub.files.has("demo.html") && pub.files.has("demo.js"));
  for (const p of Object.values(manifest.icons || {})) check("icon present: " + p, pub.files.has(p));

  const zippedManifest = JSON.parse(textOf(pub.files, "manifest.json"));
  check("zipped manifest version matches source", zippedManifest.version === manifest.version);

  const sidecar = fs.readFileSync(pub.zipPath + ".sha256", "utf8").trim().split(/\s+/)[0];
  const digest = crypto.createHash("sha256").update(pub.zip).digest("hex");
  check("sha256 sidecar matches the zip", sidecar === digest);

  const leaked = names.filter((n) => {
    if (!/\.(?:js|html|json|css|txt|md)$/i.test(n)) return false;
    return SECRET_RE.test(textOf(pub.files, n));
  });
  check("no API keys anywhere in the public zip", leaked.length === 0, leaked.join(", "));

  // Stronger than the pattern scan: take the real literals from the local
  // extension/src/secrets.js and prove none of them survive into the public
  // build. A value only counts as a secret when it appears in secrets.js and
  // nowhere else under extension/, so shared constants (model names, provider
  // labels) are not false positives. Nothing is ever printed.
  const localSecretsFile = path.join(root, "extension", "src", "secrets.js");
  if (fs.existsSync(localSecretsFile)) {
    const secretTxt = fs.readFileSync(localSecretsFile, "utf8");
    const elsewhere = new Map();
    const walk = (dir) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const abs = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(abs);
        else if (entry.isFile() && path.resolve(abs) !== path.resolve(localSecretsFile)) {
          elsewhere.set(abs, fs.readFileSync(abs, "utf8"));
        }
      }
    };
    walk(path.join(root, "extension"));
    const candidates = [];
    for (const m of secretTxt.matchAll(/(["'`])((?:(?!\1)[^"'`\n]){12,})\1/g)) {
      const v = m[2];
      if (/\s/.test(v)) continue;
      const keyShaped = /\d/.test(v) && v.length >= 20;
      if (!keyShaped && /^[A-Za-z_$][\w$]*$/.test(v)) continue;
      if (/^(https?:|text\/|application\/|image\/)/i.test(v)) continue;
      let shared = false;
      for (const t of elsewhere.values()) {
        if (t.includes(v)) { shared = true; break; }
      }
      if (!shared) candidates.push(v);
    }
    const survived = candidates.filter((v) =>
      names.some((n) => /\.(?:js|html|json|css|txt|md)$/i.test(n) && textOf(pub.files, n).includes(v))
    );
    check(
      "no local secret value survives into the public build",
      survived.length === 0,
      survived.length + " of " + candidates.length + " candidate secret(s) leaked"
    );
  } else {
    check("no local secret value survives into the public build", true);
  }

  const priv = buildInto(tmpPrivate, ["--with-secrets"]);
  const privSecrets = textOf(priv.files, "src/secrets.js");
  check("--with-secrets includes the local key file", SECRET_RE.test(privSecrets));
  check("--with-secrets build still contains manifest", priv.files.has("manifest.json"));
} finally {
  for (const dir of [tmpPublic, tmpPrivate]) {
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
  }
}

if (failures) {
  console.log("\nRELEASE CHECKS FAILED (" + failures + " of " + checks + ")");
  process.exitCode = 1;
} else {
  console.log("\nALL RELEASE CHECKS PASSED (" + checks + ")");
}
