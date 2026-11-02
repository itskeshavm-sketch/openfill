/* Deterministic resume parser tests. Verifies that profile fields are filled
 * ONLY from explicit resume facts, with no AI/gateway involved.
 * Run: node tools/test-parse-resume.js */
const fs = require("fs");
const path = require("path");
const { parseResume } = require("../extension/src/parseResume.js");
const ziplite = require("../extension/src/zipLite.js");

const root = path.join(__dirname, "..");
const master = fs.readFileSync(path.join(root, "tools/resume-sample.txt"), "utf8").trim();
const p = parseResume(master);

const checks = [
  ["fullName", p.fullName === "Sample Dev"],
  ["firstName", p.firstName === "Sample"],
  ["lastName", p.lastName === "Dev"],
  ["email", p.email === "sample.dev@example.com"],
  ["phone", p.phone === "5550101234"],
  ["phoneCode", p.phoneCode === "+91"],
  ["linkedin", /linkedin\.com\/in\/sample-dev-swe/i.test(p.linkedin || "")],
  ["github", /github\.com\/sample-dev/i.test(p.github || "")],
  ["city", p.city === "Sample Town"],
  ["country", p.country === "India"],
  ["degree", p.degree === "B.Tech"],
  ["major", p.major === "Computer Science"],
  ["school", /National Institute of Technology/i.test(p.school || "") && /Sample City/i.test(p.school || "")],
  ["gradYear", p.gradYear === "2016"],
  ["gradMonth", p.gradMonth === "May"],
  ["gpa", p.gpa === "8.7/10"],
  ["currentCompany", p.currentCompany === "Microsoft"],
  ["currentTitle", p.currentTitle === "Senior Software Engineer"],
  ["yearsExperience", p.yearsExperience === "10"],
  ["skills", /CUDA/i.test(p.skills || "") && /Python/i.test(p.skills || "")],
  ["no invented EEO", !("gender" in p) && !("ethnicity" in p) && !("veteran" in p) && !("disability" in p)],
  ["no invented address", !("address1" in p) && !("zip" in p) && !("birthday" in p)],
];

console.log("parsed fields:", Object.keys(p).length);
console.log(JSON.stringify(p, null, 2));

let fail = 0;
for (const [name, ok] of checks) {
  if (!ok) fail++;
  console.log((ok ? "PASS" : "FAIL") + "  " + name + (ok ? "" : "  (got: " + String(p[name]) + ")"));
}

// Real-world failure shape: a PDF whose text layer is one giant line
// (no line breaks). Layout repair must recover sections, and education must
// pick the HIGHEST degree with its own school/major/year.
for (const fixture of ["resume-sample-tester-glued.txt", "resume-sample-tester-clean.txt"]) {
  const raw = fs.readFileSync(path.join(root, "tools", fixture), "utf8");
  const a = parseResume(raw);
  const label = fixture.replace(/^resume-|\.txt$/g, "");
  const samChecks = [
    [label + ": name", a.fullName === "Sample Tester"],
    [label + ": email", a.email === "sample.tester@example.com"],
    [label + ": phone", a.phone === "5550212345" && a.phoneCode === "+91"],
    [label + ": city", a.city === "Sample Nagar" && a.country === "India"],
    [label + ": highest degree", a.degree === "M.S."],
    [label + ": major", a.major === "Industrial Engineering/Operations"],
    [label + ": school", /Sample Institute Mumbai/i.test(a.school || "") && /Sample Institute Advanced/i.test(a.school || "")],
    [label + ": gradYear", a.gradYear === "2003"],
    [label + ": current title", /Director/i.test(a.currentTitle || "") && /Supply Chain/i.test(a.currentTitle || "")],
    [label + ": current company", /Consumer|F&B/i.test(a.currentCompany || "")],
    [label + ": years", a.yearsExperience === "24"],
    [label + ": work history extracted", (a.workHistory || []).length >= 2],
    [label + ": work history contributions", (a.workHistory || []).some((w) => /ASRS|control tower|sourcing/i.test(w.summary || ""))],
    [label + ": education history", (a.educationHistory || []).length === 2 && a.educationHistory.some((e) => e.degree === "M.S.") && a.educationHistory.some((e) => e.degree === "B.E.")],
    [label + ": no invented EEO", !("gender" in a) && !("veteran" in a) && !("disability" in a)],
  ];
  if (/clean/.test(fixture)) {
    const companies = (a.workHistory || []).map((w) => w.company.toLowerCase()).join(" | ");
    samChecks.push(
      [label + ": all five companies", ["mccain", "welspun", "dyson", "accenture"].every((c) => companies.includes(c))],
      [label + ": role dates", (a.workHistory || []).some((w) => w.start === "Aug 2017" && w.end === "Dec 2021")]
    );
  }
  for (const [name, ok] of samChecks) {
    if (!ok) fail++;
    console.log((ok ? "PASS" : "FAIL") + "  " + name + (ok ? "" : "  (got: " + JSON.stringify(a) + ")"));
  }
}

// Negative control: a cover letter's salutation must NOT become the name.
const cover = parseResume("Dear Hiring Manager,\n\nI am applying for the backend role.\n\nSincerely,\nRiya Sharma\nriya@example.com");
const coverChecks = [
  ["cover letter: no name from salutation", cover.fullName !== "Dear Hiring Manager"],
  ["cover letter: email still found", cover.email === "riya@example.com"],
];
for (const [name, ok] of coverChecks) {
  if (!ok) fail++;
  console.log((ok ? "PASS" : "FAIL") + "  " + name);
}

// PDF path: extraction + parser together (embedded fonts, real Chrome PDF).
try {
  const b = fs.readFileSync(path.join(root, "tools/sample-resume.pdf"));
  const ab = b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength);
  const ex = ziplite.extract("sample-resume.pdf", new Uint8Array(ab));
  const pp = parseResume(ex.text || "");
  const pdfChecks = [
    ["pdf: name", pp.fullName === "Sample Dev"],
    ["pdf: email", pp.email === "sample.dev@example.com"],
    ["pdf: degree", pp.degree === "B.Tech"],
    ["pdf: school", /National Institute of Technology/i.test(pp.school || "")],
    ["pdf: current company", pp.currentCompany === "Microsoft"],
  ];
  for (const [name, ok] of pdfChecks) {
    if (!ok) fail++;
    console.log((ok ? "PASS" : "FAIL") + "  " + name + (ok ? "" : "  (got: " + JSON.stringify(pp) + ")"));
  }
} catch (e) {
  fail++;
  console.log("FAIL  pdf fixture: " + String(e.message || e));
}

console.log(fail ? fail + " FAILED" : "ALL RESUME-PARSER CHECKS PASSED");
process.exit(fail ? 1 : 0);
