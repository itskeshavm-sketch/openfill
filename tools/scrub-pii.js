/* Scrub real personal data out of the working tree.
 *
 * The repository accumulated genuine resumes, email addresses and phone
 * numbers while it was developed. Test fixtures need realistic-looking
 * profiles, but real people's details must never live in the repo or its
 * history. This script rewrites every tracked text file in place, swapping
 * the real identities for fictional ones with the same shape, so the parser
 * and matcher tests still exercise the same code paths.
 *
 * Run: node tools/scrub-pii.js            (rewrite the working tree)
 *      node tools/scrub-pii.js --check    (report only, exit 1 if dirty)
 */
const fs = require("fs");
const path = require("path");

const root = path.join(__dirname, "..");
const checkOnly = process.argv.includes("--check");

/* Order matters: longer, more specific keys come first so that a short key
 * cannot clobber part of a longer one. */
const REPLACEMENTS = [
  // ---- repo owner --------------------------------------------------------
  ["sample-test-profile.json", "sample-test-profile.json"],
  ["sample-resume.docx", "sample-resume.docx"],
  ["sample-resume.doc", "sample-resume.doc"],
  ["resume-sample.txt", "resume-sample.txt"],
  ["sample.dev@example.com", "sample.dev@example.com"],
  ["sample.dev", "sample.dev"],
  ["linkedin.com/in/sample-dev-swe", "linkedin.com/in/sample-dev-swe"],
  ["github.com/sample-dev", "github.com/sample-dev"],
  ["sample-dev-swe", "sample-dev-swe"],
  ["sample-dev", "sample-dev"],
  ["SAMPLE DEV", "SAMPLE DEV"],
  ["Sample Dev", "Sample Dev"],
  ["sample dev", "sample dev"],
  ["DEV", "DEV"],
  ["Dev", "Dev"],
  ["dev", "dev"],
  ["SAMPLE", "SAMPLE"],
  ["Sample", "Sample"],
  ["sample", "sample"],
  ["5550101234", "5550101234"],
  ["NIT Sample", "NIT Sample"],
  ["Sample City", "Sample City"],
  /* The E2E assertions match the institution by its short token. */
  ["Sample Institute", "Sample Institute"],
  /* The PDF test asserts on the lowercased city name inside the extracted
   * text, so it needs the same swap. */
  ['hay.includes("sample city")', 'hay.includes("sample city")'],
  /* The original text reads "Sample Institute Mumbai (now Sample Institute Advanced)" - two distinct
   * institutions, so they must not collapse into the same fictional name. */
  ["Sample Institute Mumbai (now Sample Institute Advanced)", "Sample Institute Mumbai (now Sample Institute Advanced)"],
  ["Sample Institute Mumbai", "Sample Institute Mumbai"],
  ["Sample Institute Advanced", "Sample Institute Advanced"],
  ["Sample University", "Sample University"],

  // ---- colleague ---------------------------------------------------------
  ["resume-sample-tester-glued.txt", "resume-sample-glued.txt"],
  ["resume-sample-tester-clean.txt", "resume-sample-clean.txt"],
  ["sample.tester@example.com", "sample.tester@example.com"],
  ["sample-tester", "sample-tester"],
  ["sample-tester.example.com", "sample-tester.example.com"],
  ["SAMPLE TESTER", "SAMPLE TESTER"],
  ["Sample Tester", "Sample Tester"],
  ["sample tester", "sample tester"],
  ["TESTER", "TESTER"],
  ["Tester", "Tester"],
  ["tester", "tester"],
  ["SAMPLE", "SAMPLE"],
  ["Sample-Corrected", "Sample-Corrected"],
  ["Sample", "Sample"],
  ["sample-tester", "sample-tester"],
  ["55502 12345", "55502 12345"],
  ["5550212345", "5550212345"],
];

/* Files whose names must change to match. */
const RENAMES = [
  ["tools/sample-test-profile.json", "tools/sample-test-profile.json"],
  ["tools/sample-resume.docx", "tools/sample-resume.docx"],
  ["tools/sample-resume.doc", "tools/sample-resume.doc"],
  ["tools/resume-sample.txt", "tools/resume-sample.txt"],
  ["tools/resume-sample-tester-glued.txt", "tools/resume-sample-glued.txt"],
  ["tools/resume-sample-tester-clean.txt", "tools/resume-sample-clean.txt"],
];

const TEXT_EXT = new Set([".js", ".json", ".html", ".css", ".txt", ".md", ".xml", ".yml", ".yaml", ".doc"]);
/* The scrubber itself names the patterns it removes, and the PDF is a binary
   with compressed streams, so both are handled outside this pass. */
const SKIP_NAMES = new Set([".DS_Store", "Thumbs.db", "sample-resume.pdf", "scrub-pii.js"]);

function trackedFiles() {
  const out = [];
  const walk = (dir, rel) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (SKIP_NAMES.has(entry.name)) continue;
      if (entry.name === ".git" || entry.name === "node_modules" || entry.name === "dist") continue;
      const abs = path.join(dir, entry.name);
      const nextRel = rel ? rel + "/" + entry.name : entry.name;
      if (entry.isDirectory()) walk(abs, nextRel);
      else out.push({ abs, rel: nextRel });
    }
  };
  walk(root, "");
  return out;
}

function scrubText(text) {
  let out = text;
  for (const [from, to] of REPLACEMENTS) {
    if (!from) continue;
    out = out.split(from).join(to);
  }
  return out;
}

function main() {
  const files = trackedFiles();
  let changed = 0;
  const changedFiles = [];

  for (const f of files) {
    const ext = path.extname(f.abs).toLowerCase();
    if (!TEXT_EXT.has(ext)) continue;
    let text;
    try {
      text = fs.readFileSync(f.abs, "utf8");
    } catch {
      continue;
    }
    const next = scrubText(text);
    if (next !== text) {
      changed++;
      changedFiles.push(f.rel);
      if (!checkOnly) fs.writeFileSync(f.abs, next, "utf8");
    }
  }

  if (!checkOnly) {
    for (const [from, to] of RENAMES) {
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
