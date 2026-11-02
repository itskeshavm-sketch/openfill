/* End-to-end simulation of the REAL resume-mapping pipeline (extension/src/mapCore.js)
 * against the live gateway — identical code path the options page runs.
 *
 * Scenario A: profile already FULL (sample import, ~30 fields) — the case that
 *             used to print "AI mapping failed" although the model answered
 *             {"updates":[]} correctly. Expected: success, 0 new fields.
 * Scenario B: profile EMPTY — expected: success + real field updates.
 *
 * Run: node tools/sim-mapping.js */
const fs = require("fs");
const path = require("path");
const mapCore = require("../extension/src/mapCore.js");

const root = path.join(__dirname, "..");
const secrets = String(fs.readFileSync(path.join(root, "extension/src/secrets.js"), "utf8"));
const baseUrl = secrets.match(/baseUrl:\s*"([^"]+)"/)[1];
const apiKey = secrets.match(/apiKey:\s*"([^"]+)"/)[1];
const savedModel = "nvidia/nemotron-3.5-super-vl:free";
const alternates = [
  "cohere/north-mini-code:free",
  "nvidia/nemotron-3-ultra-550b-a55b:free",
  "nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free",
];

// same schema as the options page
const optionsSrc = String(fs.readFileSync(path.join(root, "extension/options.js"), "utf8"));
const arrStart = optionsSrc.indexOf("const PROFILE_FIELDS_JSON = [");
const arrEnd = optionsSrc.indexOf("];", arrStart);
const keys = new Function("return [" + optionsSrc.slice(arrStart + "const PROFILE_FIELDS_JSON = [".length, arrEnd) + "]")()
  .filter((k) => k[0] !== "resumeText");
const allowed = new Set(keys.map(([k]) => k));

const master = String(fs.readFileSync(path.join(root, "tools/resume-sample.txt"), "utf8")).trim();

function profileCurrent() {
  try {
    const p = JSON.parse(String(fs.readFileSync(path.join(root, "tools/sample-test-profile.json"), "utf8")));
    const prof = p.profile || p;
    const out = {};
    for (const [k] of keys) if (prof[k] != null && String(prof[k]).trim()) out[k] = String(prof[k]).trim();
    return out;
  } catch { return {}; }
}

// mirrors background.js callLLM (incl. the {data:{…}} envelope and reasoning fallback)
async function callLLM(model, messages, maxTokens) {
  const t0 = Date.now();
  try {
    const r = await fetch(baseUrl + "/chat/completions", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + apiKey },
      body: JSON.stringify({ model: model || savedModel, messages, temperature: 0, max_tokens: maxTokens }),
    });
    const txt = await r.text();
    let j = null;
    try { j = JSON.parse(txt); } catch { return { ok: false, error: "HTTP " + r.status + " non-JSON: " + txt.slice(0, 100), secs: secs(t0) }; }
    if (j && j.error) return { ok: false, error: String(j.error.message || JSON.stringify(j.error)).slice(0, 200), secs: secs(t0) };
    const inner = j && j.data ? j.data : j;
    const ch = inner && inner.choices && inner.choices[0];
    const msg = (ch && ch.message) || {};
    const content = msg.content != null && String(msg.content).trim() ? String(msg.content) : String(msg.reasoning || "");
    return { ok: true, content, secs: secs(t0) };
  } catch (e) {
    return { ok: false, error: String(e.message || e), secs: secs(t0) };
  }
}
const secs = (t0) => ((Date.now() - t0) / 1000).toFixed(1);

async function scenario(name, current, expectUpdates) {
  console.log("\n=== " + name + " (current fields: " + Object.keys(current).length + ") ===");
  const t0 = Date.now();
  const res = await mapCore.runMapping({
    master, current, keys, savedModel, alternates, callLLM,
    onProgress: (t) => console.log("  · " + t),
  });
  let applied = 0;
  const clean = mapCore.sanitizeUpdates(res.updates, allowed, () => { applied++; });
  const elapsed = secs(t0);
  console.log("  result: workedModel=" + res.workedModel + " | pieces=" + res.pieces + " | tried=[" + res.tried.join(", ") + "]");
  console.log("  errors: first=" + (res.firstErr || "—") + " | last=" + res.lastErr);
  console.log("  updates: raw=" + res.updates.length + " applied=" + applied + (clean.length ? " → " + JSON.stringify(clean).slice(0, 200) : ""));
  console.log("  elapsed: " + elapsed + "s");
  const ok = res.workedModel != null && (expectUpdates ? applied > 0 : true);
  console.log("  " + (ok ? "PASS ✓" : "FAIL ✗"));
  return ok;
}

(async () => {
  console.log("gateway: " + baseUrl + " | master chars: " + master.length);
  const a = await scenario("A. profile already populated (your case)", profileCurrent(), false);
  const b = await scenario("B. blank profile (fresh user)", {}, true);
  console.log("\n" + (a && b ? "ALL SCENARIOS PASS ✓" : "SOME SCENARIOS FAILED ✗"));
  process.exit(a && b ? 0 : 1);
})();
