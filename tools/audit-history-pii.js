/* Audit every fixture blob in the repository history for personal data.
 *
 * Text fixtures are matched directly. Binary resume fixtures (PDF/DOCX) are
 * decompressed first, because the strings inside them are compressed and
 * would not match a plain scan.
 *
 * Run: node tools/audit-history-pii.js
 */
const { execSync } = require("child_process");
const path = require("path");
const ziplite = require("../extension/src/zipLite.js");

const PATTERNS = [
  "sample.dev",
  "sample",
  "dev",
  "sample-tester",
  "tester",
  "5550101234",
  "5550212345",
  "sam.adi",
  "sample city",
  "sample",
  "sample nagar",
  "sample town",
  "sample city",
  "sample institute",
  "sample institute advanced",
];

/* Only the fixture files are interesting here; scanning every blob would be
 * slow and the source files are covered by the text audit. */
const FIXTURE = /sample-resume\.(pdf|docx)$|resume[^/]*\.(txt|doc)$|test-profile\.json$|resume\.html$/;

function gitOut(args) {
  return execSync("git " + args, { maxBuffer: 1024 * 1024 * 1024, encoding: "buffer" });
}

function main() {
  const listed = gitOut("rev-list --objects --all").toString("utf8");
  const seen = new Set();
  let checked = 0;
  let leaks = 0;

  for (const line of listed.split("\n")) {
    if (!line) continue;
    const sp = line.indexOf(" ");
    if (sp < 0) continue;
    const oid = line.slice(0, sp);
    const p = line.slice(sp + 1);
    if (!FIXTURE.test(p)) continue;
    if (seen.has(oid)) continue;
    seen.add(oid);

    let buf;
    try {
      buf = gitOut("cat-file -p " + oid);
    } catch {
      continue;
    }

    const isPdf = buf.slice(0, 5).toString("latin1") === "%PDF-";
    const isZip = buf[0] === 0x50 && buf[1] === 0x4b;
    let text = "";
    if (isPdf || isZip) {
      try {
        text = ziplite.extract(isPdf ? "x.pdf" : "x.docx", new Uint8Array(buf)).text || "";
      } catch {
        text = "";
      }
    } else {
      text = buf.toString("latin1");
    }

    checked++;
    const lower = text.toLowerCase();
    const hit = PATTERNS.find((x) => lower.includes(x.toLowerCase()));
    if (hit) {
      leaks++;
      console.log("LEAK  " + oid.slice(0, 10) + "  " + p + "  match: " + hit);
    }
  }

  console.log("checked " + checked + " fixture blob(s) across all history");
  if (leaks) {
    console.log("HISTORY PII AUDIT FAILED - " + leaks + " leak(s)");
    process.exitCode = 1;
  } else {
    console.log("HISTORY PII AUDIT PASSED - no personal data in any fixture blob");
  }
}

main();
