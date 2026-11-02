/* One-off: does the live `ultra` model answer the REAL mapping prompt at
 * different max_tokens budgets? Diagnoses "empty response content" on
 * reasoning models (hidden reasoning eats the output budget).
 * Run: node tools/diag-ultra.js */
const fs = require("fs");
const path = require("path");
const mc = require("../extension/src/mapCore.js");

const root = path.join(__dirname, "..");
const s = fs.readFileSync(path.join(root, "extension/src/secrets.js"), "utf8");
const base = s.match(/baseUrl:\s*"([^"]+)"/)[1];
const key = s.match(/apiKey:\s*"([^"]+)"/)[1];
const M = "nvidia/nemotron-3-ultra-550b-a55b:free";

const optionsSrc = fs.readFileSync(path.join(root, "extension/options.js"), "utf8");
const a = optionsSrc.indexOf("const PROFILE_FIELDS_JSON = [");
const b = optionsSrc.indexOf("];", a);
const keys = new Function("return [" + optionsSrc.slice(a + "const PROFILE_FIELDS_JSON = [".length, b) + "]")()
  .filter((k) => k[0] !== "resumeText");
const master = fs.readFileSync(path.join(root, "tools/resume-sample.txt"), "utf8").trim();
const pieces = mc.chunkText(master);
const SYSTEM = mc.buildSystem(keys);
const COMPACT = mc.buildCompactSystem(keys);

async function call(label, messages, maxTokens) {
  const t = Date.now();
  try {
    const r = await fetch(base + "/chat/completions", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + key },
      body: JSON.stringify({ model: M, messages, temperature: 0, max_tokens: maxTokens }),
    });
    const txt = await r.text();
    let j = null;
    try { j = JSON.parse(txt); } catch {}
    const inner = j && j.data ? j.data : j;
    const ch = inner && inner.choices && inner.choices[0];
    const msg = (ch && ch.message) || {};
    const c = String(msg.content || "").trim();
    console.log(
      label, "| max_tokens", maxTokens, "|", ((Date.now() - t) / 1000).toFixed(1) + "s |",
      c
        ? "CONTENT " + JSON.stringify(c.slice(0, 90))
        : "EMPTY finish=" + (ch && ch.finish_reason) +
          " reasoningLen=" + String(msg.reasoning || "").length +
          " rawErr=" + (j && j.error ? JSON.stringify(j.error) : "-") +
          " raw=" + txt.slice(0, 120).replace(/\s+/g, " ")
    );
  } catch (e) {
    console.log(label, "| max_tokens", maxTokens, "| FETCH-FAIL", String(e.message || e));
  }
}

(async () => {
  const userFull = (pi) =>
    "Current profile values (JSON): {}\n\nMERGED DOCUMENT — PART " + (pi + 1) + "/" + pieces.length + ":\n" + pieces[pi];
  for (const mt of [1200, 2000, 3000]) {
    await call("FULL p1", [{ role: "system", content: SYSTEM }, { role: "user", content: userFull(0) }], mt);
  }
  for (const mt of [800, 1500]) {
    await call("COMPACT p1", [{ role: "system", content: COMPACT }, { role: "user", content: "RESUME TEXT:\n" + pieces[0].slice(0, 1600) }], mt);
  }
})();
