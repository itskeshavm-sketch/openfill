/* Verifies PDF text extraction (ToUnicode CMap + content streams) against a
 * REAL Chrome-generated PDF with embedded subset fonts (tools/sample-resume.pdf).
 * Regenerate fixture: chrome --headless --disable-gpu --user-data-dir=%TEMP%\ofpdf
 *   --print-to-pdf=tools/sample-resume.pdf file:///<abs path>/tools/sample-resume.html
 * Run: node tools/test-pdf.js */
const fs = require("fs");
const path = require("path");
const ziplite = require("../extension/src/zipLite.js");

const p = path.join(__dirname, "sample-resume.pdf");
const b = fs.readFileSync(p);
const ab = b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength);
const r = ziplite.extract("sample-resume.pdf", new Uint8Array(ab));

console.log("ok:", r.ok, "| how:", r.how, "| chars:", (r.text || "").length);
const hay = (r.text || "").toLowerCase();
const checks = [
  ["extract ok", r.ok === true],
  ["method pdf", r.how === "pdf"],
  ["name present", hay.includes("sample dev")],
  ["email present", hay.includes("sample.dev@example.com")],
  ["employer present", hay.includes("microsoft")],
  ["degree present", hay.includes("b.tech")],
  ["school present", hay.includes("sample city")],
  ["skills present", hay.includes("rocm")],
  ["not letter-spaced", !/k\s+e\s+s\s+h\s+a\s+v/i.test(hay)],
];

let fail = 0;
for (const [name, ok] of checks) {
  if (!ok) fail++;
  console.log((ok ? "PASS" : "FAIL") + "  " + name);
}
console.log(fail ? fail + " FAILED" : "ALL PDF CHECKS PASSED");
process.exit(fail ? 1 : 0);
