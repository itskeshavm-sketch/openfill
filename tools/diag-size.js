/* Find the prompt-size / output-budget threshold at which free models stop
 * answering. Uses the real resume chunk + real field schema, scaled.
 * Run: node tools/diag-size.js */
const fs = require("fs");
const path = require("path");
const mc = require("../extension/src/mapCore.js");

const root = path.join(__dirname, "..");
const s = fs.readFileSync(path.join(root, "extension/src/secrets.js"), "utf8");
const base = s.match(/baseUrl:\s*"([^"]+)"/)[1].replace(/\/+$/, "");
const key = s.match(/apiKey:\s*"([^"]+)"/)[1];

const optionsSrc = fs.readFileSync(path.join(root, "extension/options.js"), "utf8");
const a = optionsSrc.indexOf("const PROFILE_FIELDS_JSON = [");
const b = optionsSrc.indexOf("];", a);
const keys = new Function("return [" + optionsSrc.slice(a + "const PROFILE_FIELDS_JSON = [".length, b) + "]")()
  .filter((k) => k[0] !== "resumeText");
const master = fs.readFileSync(path.join(root, "tools/resume-sample.txt"), "utf8").trim();
const SYSTEM = mc.buildSystem(keys);
const SMALL_SYSTEM = 'Return ONLY JSON: {"updates":[{"key":"firstName","value":"..."}]}. Keys: firstName, lastName, email, phone, city, school, gradYear, currentCompany, currentTitle.';

const MODELS = [
  "nvidia/nemotron-3.5-super-vl:free",
  "cohere/north-mini-code:free",
  "nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free",
];

async function call(model, system, user, maxTokens) {
  const t0 = Date.now();
  const c = new AbortController();
  const to = setTimeout(() => c.abort(), 35000);
  try {
    const r = await fetch(base + "/chat/completions", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + key },
      body: JSON.stringify({
        model,
        messages: [{ role: "system", content: system }, { role: "user", content: user }],
        temperature: 0,
        max_tokens: maxTokens,
      }),
      signal: c.signal,
    });
    const txt = await r.text();
    let j = null;
    try { j = JSON.parse(txt); } catch {}
    const inner = j && j.data ? j.data : j;
    const ch = inner && inner.choices && inner.choices[0];
    const msg = (ch && ch.message) || {};
    const content = String(msg.content || "").trim();
    const secs = ((Date.now() - t0) / 1000).toFixed(1);
    if (content) return "✓ " + secs + "s — " + content.replace(/\s+/g, " ").slice(0, 70);
    if (j && j.error) return "✗ " + secs + "s — " + String(j.error.message || JSON.stringify(j.error)).slice(0, 70);
    return "✗ " + secs + "s — empty HTTP " + r.status + " finish=" + (ch && ch.finish_reason);
  } catch (e) {
    if (e && e.name === "AbortError") return "✗ timed out 35s";
    return "✗ " + String(e.message || e).slice(0, 70);
  } finally {
    clearTimeout(to);
  }
}

(async () => {
  const cases = [
    ["small sys + 600 chars, 300 out", SMALL_SYSTEM, "RESUME:\n" + master.slice(0, 600), 300],
    ["small sys + 1200 chars, 600 out", SMALL_SYSTEM, "RESUME:\n" + master.slice(0, 1200), 600],
    ["full sys + 1200 chars, 400 out", SYSTEM, "RESUME:\n" + master.slice(0, 1200), 400],
    ["full sys + 2400 chars, 400 out", SYSTEM, "RESUME:\n" + master.slice(0, 2400), 400],
    ["full sys + 2400 chars, 1200 out", SYSTEM, "RESUME:\n" + master.slice(0, 2400), 1200],
  ];
  console.log("schema chars:", SYSTEM.length, "| small:", SMALL_SYSTEM.length);
  for (const m of MODELS) {
    console.log("\n[" + m + "]");
    for (const [label, sys, user, mt] of cases) {
      console.log("  " + label.padEnd(38), await call(m, sys, user, mt));
    }
  }
})();
