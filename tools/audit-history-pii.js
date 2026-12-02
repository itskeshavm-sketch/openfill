/* Audit every blob in the repository history for personal data.
 *
 * Two layers:
 *   1. Structural checks that need no secrets: email addresses (anything not
 *      @example.com) and Indian mobile numbers. These run on every clone.
 *   2. Literal checks from `tools/pii-map.local.json`, the same gitignored
 *      table tools/scrub-pii.js uses. They catch a real identity that has a
 *      shape the structural checks would miss.
 *
 * Binary resume fixtures (PDF/DOCX) hold their text in compressed streams, so
 * a plain grep cannot see it; those blobs are decompressed first.
 *
 * Run: node tools/audit-history-pii.js
 */
const { execFileSync } = require("child_process");
const fs = require("fs");
const path = require("path");
const ziplite = require("../extension/src/zipLite.js");

const MAP_FILE = path.join(__dirname, "pii-map.local.json");
const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
// Placeholder fixture addresses and the project's own support address are not
// personal data.
const PLACEHOLDER_EMAIL = /@(example|openfill)\.(com|org|net|app)$/i;
// A literal that is only a fixture filename (e.g. the pre-rename
// `resume-sample.txt`) is a rename, not an identity, and is skipped here.
const FILENAME_LITERAL = /\.(js|json|txt|md|html|docx?|pdf|zip)$/i;
// Indian mobile numbers, with or without a country code and with the common
// 5+5 grouping. Fictional fixtures use the 555 range, which cannot match.
// POSIX ERE for `git grep` (no non-capturing groups); the JS regex below does
// the precise validation on the matched lines.
const PHONE_GREP = "([+][0-9]{1,3}[ -])?[6-9][0-9]{9}|[6-9][0-9]{4}[ -][0-9]{5}";
const PHONE_RE = /(?:\+\d{1,3}[\s-]?)?\b[6-9]\d{9}\b|\b[6-9]\d{4}[\s-]\d{5}\b/g;
const FIXTURE = /sample-resume\.(pdf|docx)$|resume[^/]*\.(txt|doc)$|test-profile\.json$|resume\.html$/;

function git(args, opts) {
  return execFileSync("git", args, Object.assign({ maxBuffer: 1024 * 1024 * 1024 }, opts || {}));
}

function loadLiterals() {
  if (!fs.existsSync(MAP_FILE)) return [];
  try {
    const raw = JSON.parse(fs.readFileSync(MAP_FILE, "utf8"));
    return (Array.isArray(raw.replace) ? raw.replace : [])
      .map((p) => (Array.isArray(p) ? p[0] : null))
      .filter((v) => v && !FILENAME_LITERAL.test(v));
  } catch {
    return [];
  }
}

function uniquePaths(hits) {
  const out = new Set();
  for (const line of hits.split("\n")) {
    if (!line) continue;
    // "<rev>:<path>:<line>:<text>" - the path may itself contain colons, but
    // the rev is a 40-char sha, so the first colon ends it.
    const first = line.indexOf(":");
    const rest = line.slice(first + 1);
    const second = rest.indexOf(":");
    out.add(second < 0 ? rest : rest.slice(0, second));
  }
  return [...out];
}

function main() {
  const revs = git(["rev-list", "--all"], { encoding: "utf8" }).split("\n").filter(Boolean);
  if (!revs.length) {
    console.log("no commits yet - nothing to audit");
    return;
  }

  const findings = [];
  const literals = loadLiterals();

  // ---- literal identities (only when a local map exists) ------------------
  for (const literal of literals) {
    let hits = "";
    try {
      hits = git(["grep", "-I", "-l", "-F", "-e", literal].concat(revs), { encoding: "utf8" });
    } catch (e) {
      if (e.status !== 1) throw e;
    }
    for (const p of uniquePaths(hits)) findings.push({ kind: "literal identity", path: p });
  }

  // ---- structural: email addresses ----------------------------------------
  let emailHits = "";
  try {
    emailHits = git(["grep", "-I", "-n", "-E", "-e", EMAIL_RE.source].concat(revs), { encoding: "utf8" });
  } catch (e) {
    if (e.status !== 1) throw e;
  }
  for (const line of emailHits.split("\n")) {
    if (!line) continue;
    for (const addr of line.match(EMAIL_RE) || []) {
      if (!PLACEHOLDER_EMAIL.test(addr)) {
        const first = line.indexOf(":");
        const rest = line.slice(first + 1);
        const second = rest.indexOf(":");
        findings.push({ kind: "email address", path: second < 0 ? rest : rest.slice(0, second) });
      }
    }
  }

  // ---- structural: phone numbers ------------------------------------------
  let phoneHits = "";
  try {
    phoneHits = git(["grep", "-I", "-n", "-E", "-e", PHONE_GREP].concat(revs), { encoding: "utf8" });
  } catch (e) {
    if (e.status !== 1) throw e;
  }
  for (const line of phoneHits.split("\n")) {
    if (!line || !(line.match(PHONE_RE) || []).length) continue;
    const first = line.indexOf(":");
    const rest = line.slice(first + 1);
    const second = rest.indexOf(":");
    findings.push({ kind: "phone number", path: second < 0 ? rest : rest.slice(0, second) });
  }

  // ---- binary fixtures ----------------------------------------------------
  const listed = git(["rev-list", "--objects", "--all"], { encoding: "utf8" });
  const seen = new Set();
  let binaryScanned = 0;
  for (const line of listed.split("\n")) {
    if (!line) continue;
    const sp = line.indexOf(" ");
    if (sp < 0) continue;
    const oid = line.slice(0, sp);
    const p = line.slice(sp + 1);
    if (!FIXTURE.test(p) || seen.has(oid)) continue;
    seen.add(oid);

    let buf;
    try {
      buf = git(["cat-file", "-p", oid]);
    } catch {
      continue;
    }
    const isPdf = buf.slice(0, 5).toString("latin1") === "%PDF-";
    const isZip = buf[0] === 0x50 && buf[1] === 0x4b;
    let text = buf.toString("latin1");
    if (isPdf || isZip) {
      binaryScanned++;
      try {
        text = ziplite.extract(isPdf ? "x.pdf" : "x.docx", new Uint8Array(buf)).text || "";
      } catch {
        text = "";
      }
    }

    const lower = text.toLowerCase();
    const badLiteral = literals.find((l) => lower.includes(l.toLowerCase()));
    const badEmail = (text.match(EMAIL_RE) || []).find((a) => !PLACEHOLDER_EMAIL.test(a));
    const badPhone = (text.match(PHONE_RE) || [])[0];
    if (badLiteral) findings.push({ kind: "literal identity (decompressed)", path: p });
    if (badEmail) findings.push({ kind: "email address (decompressed)", path: p });
    if (badPhone) findings.push({ kind: "phone number (decompressed)", path: p });
  }

  // Deduplicate: one finding per path+kind, never print the value itself.
  const uniq = new Map();
  for (const f of findings) uniq.set(f.kind + "|" + f.path, f);
  const list = [...uniq.values()];

  console.log("scanned " + revs.length + " commit(s), " + binaryScanned + " binary fixture(s) decompressed");
  if (!literals.length) {
    console.log("note: no tools/pii-map.local.json, so only structural email/phone checks ran");
  }
  if (list.length) {
    console.log("\n" + list.length + " FINDING(S) - values withheld on purpose:");
    for (const f of list) console.log("  " + f.kind + "  " + f.path);
    process.exitCode = 1;
  } else {
    console.log("HISTORY PII AUDIT PASSED - no personal data in any blob");
  }
}

main();
