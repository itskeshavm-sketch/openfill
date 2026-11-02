/* zipLite — dependency-free ZIP/DEFLATE reader + .docx/.doc/.txt text
 * extraction for OpenFill's options page. The AI decides where extracted
 * values land; this file only gets the bytes into text.
 * Exposes __OF.ziplite in the browser; module.exports under Node (tests). */
(function (global) {
  "use strict";

  /* ---------------- DEFLATE (RFC 1951) ---------------- */
  const LEN_BASE = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
  const LEN_EXTRA = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
  const DIST_BASE = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577];
  const DIST_EXTRA = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13];
  const CLEN_ORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];

  function inflate(src) {
    // Accepts raw deflate. If zlib-wrapped (0x78 header), skip header/foot… word files use raw deflate inside zip — this handles both defensively.
    let pos = 0;
    if (src.length > 2 && (src[0] & 0x0f) === 8 && ((src[0] << 8) | src[1]) % 31 === 0) pos = 2; // zlib wrapper
    let bitBuf = 0, bitCnt = 0;
    // strict per-bit reader: never pre-loads ahead, so dropping the current
    // byte at a stored-block boundary is a faithful byte-align, not data loss
    function readBit() {
      if (bitCnt === 0) {
        bitBuf = src[pos++] || 0;
        bitCnt = 8;
      }
      const v = bitBuf & 1;
      bitBuf >>>= 1;
      bitCnt--;
      return v;
    }
    function readBits(n) {
      let v = 0;
      for (let i = 0; i < n; i++) v |= readBit() << i;
      return v;
    }
    function buildTree(lengths) {
      const counts = new Array(16).fill(0);
      for (const L of lengths) if (L) counts[L]++;
      const symbols = new Array(lengths.length);
      const offs = new Array(16).fill(0);
      for (let i = 1; i < 16; i++) offs[i] = offs[i - 1] + counts[i - 1];
      const off = offs.slice();
      for (let s = 0; s < lengths.length; s++) if (lengths[s]) symbols[off[lengths[s]]++] = s;
      return { counts, symbols };
    }
    function decodeSym(h) {
      let code = 0, first = 0, index = 0;
      for (let len = 1; len <= 15; len++) {
        code |= readBit();
        const count = h.counts[len];
        if (code - first < count) return h.symbols[index + (code - first)];
        index += count;
        first = (first + count) << 1;
        code <<= 1;
      }
      throw new Error("bad huffman code");
    }
    const out = [];
    let blockEnd = false;
    while (!blockEnd) {
      const bfinal = readBits(1);
      const btype = readBits(2);
      if (btype === 0) {
        bitBuf = 0; bitCnt = 0; // discard remainder bits
        const len = src[pos] | (src[pos + 1] << 8); pos += 4; // LEN + NLEN
        for (let i = 0; i < len; i++) out.push(src[pos + i]);
        pos += len;
        blockEnd = bfinal === 1;
      } else {
        let litTree, distTree;
        if (btype === 1) {
          litTree = buildTree(fixedLengths());
          distTree = buildTree(fixedDists());
        } else {
          const hlit = readBits(5) + 257, hdist = readBits(5) + 1, hclen = readBits(4) + 4;
          const clenLengths = new Array(19).fill(0);
          for (let i = 0; i < hclen; i++) clenLengths[CLEN_ORDER[i]] = readBits(3);
          const clenTree = buildTree(clenLengths);
          const lens = [];
          while (lens.length < hlit + hdist) {
            const sym = decodeSym(clenTree);
            if (sym < 16) lens.push(sym);
            else if (sym === 16) { const p = lens[lens.length - 1], n = 3 + readBits(2); for (let i = 0; i < n; i++) lens.push(p); }
            else if (sym === 17) { const n = 3 + readBits(3); for (let i = 0; i < n; i++) lens.push(0); }
            else { const n = 11 + readBits(7); for (let i = 0; i < n; i++) lens.push(0); }
          }
          litTree = buildTree(lens.slice(0, hlit));
          distTree = buildTree(lens.slice(hlit, hlit + hdist).map((L) => L || 0));
        }
        // decode symbols
        for (;;) {
          const sym = decodeSym(litTree);
          if (sym < 256) out.push(sym);
          else if (sym === 256) break;
          else {
            const li = sym - 257;
            if (li >= LEN_BASE.length) throw new Error("bad length symbol");
            const len = LEN_BASE[li] + readBits(LEN_EXTRA[li]);
            const dsym = decodeSym(distTree);
            if (dsym >= DIST_BASE.length) throw new Error("bad dist symbol");
            const dist = DIST_BASE[dsym] + readBits(DIST_EXTRA[dsym]);
            if (dist > out.length) throw new Error("dist too far");
            for (let i = 0; i < len; i++) out.push(out[out.length - dist]);
          }
        }
        blockEnd = bfinal === 1;
      }
    }
    return new Uint8Array(out);
  }
  function fixedLengths() {
    const lengths = new Array(288).fill(8);
    for (let i = 144; i < 256; i++) lengths[i] = 9;
    for (let i = 256; i < 280; i++) lengths[i] = 7;
    for (let i = 280; i < 288; i++) lengths[i] = 8;
    return lengths;
  }
  function fixedDists() {
    return new Array(30).fill(5);
  }

  /* ---------------- ZIP reader ---------------- */
  // Accept ArrayBuffer or any typed-array view; views are copied to an exact
  // buffer so DataView gets what the spec requires.
  function asAB(v) {
    if (v instanceof ArrayBuffer) return v;
    if (v && ArrayBuffer.isView(v)) return v.buffer.slice(v.byteOffset, v.byteOffset + v.byteLength);
    if (v && v.buffer) return asAB(v.buffer);
    throw new Error("extract: unsupported binary input type");
  }

  function unzip(bufIn) {
    const buf = asAB(bufIn);
    const dv = new DataView(buf);
    const bytes = new Uint8Array(buf);
    // find EOCD
    let eocd = -1;
    for (let i = buf.byteLength - 22; i >= 0 && i > buf.byteLength - 66000; i--) {
      if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
    }
    if (eocd < 0) throw new Error("not a zip (no EOCD)");
    const count = dv.getUint16(eocd + 10, true);
    let ptr = dv.getUint32(eocd + 16, true);
    const files = new Map();
    for (let n = 0; n < count; n++) {
      if (dv.getUint32(ptr, true) !== 0x02014b50) break;
      const method = dv.getUint16(ptr + 10, true);
      const compSize = dv.getUint32(ptr + 20, true);
      const nameLen = dv.getUint16(ptr + 28, true);
      const extraLen = dv.getUint16(ptr + 30, true);
      const commentLen = dv.getUint16(ptr + 32, true);
      const localOff = dv.getUint32(ptr + 42, true);
      const name = new TextDecoder().decode(bytes.subarray(ptr + 46, ptr + 46 + nameLen));
      // local header
      const lNameLen = dv.getUint16(localOff + 26, true);
      const lExtraLen = dv.getUint16(localOff + 28, true);
      const dataStart = localOff + 30 + lNameLen + lExtraLen;
      let data = bytes.subarray(dataStart, dataStart + compSize);
      if (method === 8) data = inflate(new Uint8Array(data)); // copy: inflate mutates indexes only — fine
      else if (method !== 0) { ptr += 46 + nameLen + extraLen + commentLen; continue; }
      files.set(name, method === 0 ? new Uint8Array(data) : data);
      ptr += 46 + nameLen + extraLen + commentLen;
    }
    return files;
  }

  /* ---------------- text decoders ---------------- */
  function xmlToText(xml) {
    let s = xml
      .replace(/<\/w:p>/g, "\n")
      .replace(/<w:tab[^>]*\/>/g, "\t")
      .replace(/<w:br[^>]*\/>/g, "\n")
      .replace(/<[^>]+>/g, "");
    const ents = { "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&apos;": "'", "&#39;": "'" };
    s = s.replace(/&(amp|lt|gt|quot|apos|#39);/g, (m) => ents[m] || m);
    return s.replace(/\n{3,}/g, "\n\n").trim();
  }

  function docxText(buf) {
    const files = unzip(buf);
    const main = files.get("word/document.xml");
    if (!main) throw new Error("word/document.xml missing (not a docx?)");
    const parts = [xmlToText(new TextDecoder().decode(main))];
    // headers/footers rarely hold resume body — skip for now.
    return parts.join("\n\n");
  }

  // Legacy binary .doc — best-effort: pull printable strings (utf-16le runs +
  // ascii runs). Plain-body docs usually survive this intact.
  function docText(buf) {
    const bytes = new Uint8Array(buf);
    const pieces = [];
    let run = [];
    const flushAscii = () => { if (run.length >= 16) pieces.push({ pos: asciiPos, text: run.join("") }); run = []; };
    let asciiPos = 0;
    for (let i = 0; i < bytes.length; i++) {
      const b = bytes[i];
      if ((b >= 0x20 && b < 0x7f) || b === 0x0a || b === 0x0d) { if (!run.length) asciiPos = i; run.push(String.fromCharCode(b)); }
      else flushAscii();
    }
    flushAscii();
    // utf-16le runs
    run = [];
    let u16Pos = 0;
    const flushU16 = () => { if (run.length >= 10) pieces.push({ pos: u16Pos, text: run.join("") }); run = []; };
    for (let i = 0; i + 1 < bytes.length; i += 2) {
      const lo = bytes[i], hi = bytes[i + 1];
      if ((hi === 0 && (((lo >= 0x20 && lo < 0x7f)) || lo === 0x0a || lo === 0x0d))) { if (!run.length) u16Pos = i; run.push(String.fromCharCode(lo)); }
      else flushU16();
    }
    flushU16();
    pieces.sort((a, b) => a.pos - b.pos);
    const text = pieces.map((p) => p.text.trim()).filter(Boolean).join("\n");
    return text;
  }

  // sanity check: real resume-ish prose, not binary junk like zip directory
  // listings ("[Content_Types].xml … PK") that a string scan can harvest.
  function looksLikeProse(text) {
    if (!text) return false;
    const words = text.match(/[A-Za-z]{3,}/g) || [];
    if (words.length < 20) return false;
    const letters = (text.match(/[A-Za-z]/g) || []).length;
    return letters / text.length >= 0.5;
  }

  function extract(name, bufIn) {
    const buf = asAB(bufIn);
    const lname = String(name || "").toLowerCase();
    try {
      if (lname.endsWith(".docx")) {
        const t = docxText(buf);
        if (!looksLikeProse(t)) throw new Error("docx decoded but text looked empty/binary");
        return { ok: true, how: "docx", text: t };
      }
      if (lname.endsWith(".doc")) {
        const t = docText(buf);
        if (!looksLikeProse(t)) throw new Error("legacy .doc text scan found no readable prose");
        return { ok: true, how: "doc(best-effort)", text: t };
      }
      if (lname.endsWith(".txt") || lname.endsWith(".md")) {
        const t = new TextDecoder().decode(buf);
        if (!looksLikeProse(t)) throw new Error("text file looked empty/binary");
        return { ok: true, how: "text", text: t };
      }
      if (lname.endsWith(".pdf")) return { ok: false, how: "pdf", text: "", msg: "PDF text extraction not supported — the file still attaches; paste text manually." };
      return { ok: false, how: "unknown", text: "", msg: "Unsupported resume type." };
    } catch (e) {
      return { ok: false, how: "error", text: "", msg: String(e.message || e).slice(0, 160) };
    }
  }

  const ziplite = { unzip, inflate, extract, xmlToText, docText, docxText };

  if (typeof module !== "undefined" && module.exports) module.exports = ziplite;
  else {
    const w = global && global.__OF ? global.__OF : (global.__OF = {});
    w.ziplite = ziplite;
  }
})(typeof self !== "undefined" ? self : globalThis);
