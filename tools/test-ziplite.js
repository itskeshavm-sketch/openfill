/* Verifies zipLite against REAL deflate-compressed zip data (what Word writes
 * inside .docx). Builds a minimal, valid .docx in Node, round-trips it through
 * __OF.ziplite.docxText, and diffs the text.
 * Run: node tools/test-ziplite.js */
const zlib = require("zlib");
const fs = require("fs");
const path = require("path");
const ziplite = require("../extension/src/zipLite.js");

function u16(n) { return Buffer.from([n & 255, (n >> 8) & 255]); }
function u32(n) { return Buffer.from([n & 255, (n >> 8) & 255, (n >> 16) & 255, (n >>> 24) & 255]); }

// Build a zip file with DEFLATE entries (method 8) — the real-world case.
function buildZip(entries, method) {
  const parts = [];
  const central = [];
  let offset = 0;
  for (const [name, content] of entries) {
    const nameB = Buffer.from(name, "utf8");
    const raw = Buffer.from(content, "utf8");
    const data = method === 8 ? zlib.deflateRawSync(raw) : raw;
    const lh = Buffer.concat([
      u32(0x04034b50), u16(20), u16(0), u16(method), u16(0), u16(0),
      u32(0), u32(data.length), u32(raw.length), u16(nameB.length), u16(0), nameB,
    ]);
    const ch = Buffer.concat([
      u32(0x02014b50), u16(20), u16(20), u16(0) /* flags */, u16(method), u16(0) /* time */, u16(0) /* date */,
      u32(0) /* crc */, u32(data.length), u32(raw.length), u16(nameB.length), u16(0), u16(0),
      u16(0), u16(0), u32(0), u32(offset), nameB,
    ]);
    parts.push(lh, data);
    central.push(ch);
    offset += lh.length + data.length;
  }
  const cd = Buffer.concat(central);
  const eocd = Buffer.concat([
    u32(0x06054b50), u16(0), u16(0), u16(entries.length), u16(entries.length),
    u32(cd.length), u32(offset), u16(0),
  ]);
  return Buffer.concat([...parts, cd, eocd]);
}

// realistic resume text with entities + long paragraphs (dynamic huffman stress)
const RESUME = `SAMPLE DEV — Senior Software Engineer (Sample Town, India)
EXPERIENCE
Microsoft — Senior Software Engineer, Azure Core Compute, Sample Town | Aug 2023 – Present
- Cut VM live-migration p99 latency by 18% across three Azure regions by reworking the memory-copy pipeline.
- Sharded the team's nightly regression suite from 6 hours to 2.5 hours; adopted by four sibling teams. non-ascii test: naïve café — “curly quotes” & ampersand &lt;&gt;
Intel — Staff Engineer, oneAPI Performance Libraries, Sample Town | Apr 2021 – Jul 2023
- Optimized MKL GEMM kernels by ~11% on 4th Gen Xeon through tiling and prefetch changes x${" repeated phrase to force dynamic huffman blocks beyond baseline tables. ".repeat(20)}
EDUCATION
B.Tech, Computer Science — NIT Sample — May 2016 | GPA 8.7/10`;

const documentXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${RESUME
  .split("\n")
  .map((line) => `<w:p><w:r><w:t xml:space="preserve">${line.replace(/&/g, "&amp;").replace(/</g, "&lt;")}</w:t></w:r></w:p>`)
  .join("")}</w:body></w:document>`;

const entries = [
  ["[Content_Types].xml", `<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`],
  ["_rels/.rels", `<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`],
  ["word/document.xml", documentXml],
];

let failures = 0;
for (const method of [8, 0]) {
  const zip = buildZip(entries, method);
  const buf = zip.buffer.slice(zip.byteOffset, zip.byteOffset + zip.byteLength);
  try {
    const out = ziplite.docxText(buf);
    const norm = (s) => s.replace(/\r/g, "");
    if (norm(out) === norm(RESUME)) {
      console.log(`method ${method}: PASS (${out.length} chars round-tripped)`);
    } else {
      failures++;
      console.log(`method ${method}: MISMATCH\n--- got ---\n${out.slice(0, 400)}\n--- expected ---\n${RESUME.slice(0, 400)}`);
    }
  } catch (e) {
    failures++;
    console.log(`method ${method}: THROW ${e.message}`);
  }
}

// write a real .docx the user could even open in Word (stored variant for compat)
const docxPath = path.join(__dirname, "sample-resume.docx");
fs.writeFileSync(docxPath, buildZip(entries, 8));
console.log("sample .docx written:", docxPath);

process.exit(failures ? 1 : 0);
