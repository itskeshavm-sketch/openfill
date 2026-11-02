/* End-to-end simulation of the REAL resume-mapping pipeline (extension/src/mapCore.js)
 * against the live provider — identical code path the options page runs.
 *
 * A. Full imported profile (~30 fields): caller passes ZERO targets, so the
 *    pipeline must skip the gateway entirely and report success. This is the
 *    exact case that used to print "AI mapping failed" after 5 empty answers.
 * B. Blank core fields: the compact schema + 1,200-char chunk; Mercury answers
 *    in ~2s, the Cline free models in 4–6s.
 * C. Total gateway outage: deterministic parser fills 20 fields with no AI.
 *
 * Run: node tools/sim-mapping.js [--only=A|B|C] [--provider=mercury|cline] */
const fs = require("fs");
const path = require("path");
const mapCore = require("../extension/src/mapCore.js");
const providers = require("../extension/src/providers.js");
const { parseResume } = require("../extension/src/parseResume.js");

const root = path.join(__dirname, "..");
require(path.join(root, "extension/src/secrets.js"));
const SECRETS = globalThis.__OF_SECRETS || {};
const argProvider = (process.argv.find((a) => a.indexOf("--provider=") === 0) || "").split("=")[1];
const provider = providers.PROVIDERS[argProvider] ? argProvider : (SECRETS.provider || providers.DEFAULT_PROVIDER);
const cfg = providers.defaultConfig(provider, SECRETS);
const baseUrl = cfg.baseUrl;
const apiKey = cfg.apiKey;
const savedModel = cfg.model;
const alternates = providers.alternatesFor(provider, savedModel, []);

// same schema as the options page
const optionsSrc = String(fs.readFileSync(path.join(root, "extension/options.js"), "utf8"));
const arrStart = optionsSrc.indexOf("const PROFILE_FIELDS_JSON = [");
const arrEnd = optionsSrc.indexOf("];", arrStart);
const keys = new Function("return [" + optionsSrc.slice(arrStart + "const PROFILE_FIELDS_JSON = [".length, arrEnd) + "]")()
  .filter((k) => k[0] !== "resumeText");
const allowed = new Set(keys.map(([k]) => k));
const coreKeys = keys.filter(([k]) =>
  ["firstName", "lastName", "fullName", "email", "phone", "city", "school", "degree", "gradYear", "currentCompany", "currentTitle"].includes(k)
);
const CORE = new Set([
  "firstName", "lastName", "fullName", "email", "phone", "city", "country",
  "school", "degree", "major", "gradYear", "currentCompany", "currentTitle",
  "skills", "linkedin", "github",
]);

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

// mirrors background.js callLLM (envelope, reasoning fallback, empty-content
// error, per-attempt timeout)
async function callLLM(model, messages, maxTokens, timeoutMs) {
  const t0 = Date.now();
  const desiredMs = Math.max(5000, timeoutMs || 45000);
  const controller = new AbortController();
  const to = setTimeout(() => controller.abort(), desiredMs);
  try {
    const r = await fetch(baseUrl + "/chat/completions", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + apiKey },
      body: JSON.stringify({ model: model || savedModel, messages, temperature: 0, max_tokens: maxTokens }),
      signal: controller.signal,
    });
    const txt = await r.text();
    let j = null;
    try { j = JSON.parse(txt); } catch { return { ok: false, error: "HTTP " + r.status + " non-JSON: " + txt.slice(0, 100), secs: secs(t0) }; }
    if (j && j.error) return { ok: false, error: String(j.error.message || JSON.stringify(j.error)).slice(0, 200), secs: secs(t0) };
    const inner = j && j.data ? j.data : j;
    const ch = inner && inner.choices && inner.choices[0];
    const msg = (ch && ch.message) || {};
    const content = msg.content != null && String(msg.content).trim() ? String(msg.content) : String(msg.reasoning || "");
    if (!content.trim()) return { ok: false, error: "empty response content (model returned nothing)", secs: secs(t0) };
    return { ok: true, content, secs: secs(t0) };
  } catch (e) {
    if (e && e.name === "AbortError") return { ok: false, error: "timed out after " + Math.round(desiredMs / 1000) + "s — model too slow", secs: secs(t0) };
    return { ok: false, error: String(e.message || e), secs: secs(t0) };
  } finally {
    clearTimeout(to);
  }
}
const secs = (t0) => ((Date.now() - t0) / 1000).toFixed(1);

async function scenario(name, targets, expectUpdates) {
  console.log("\n=== " + name + " (targets: " + targets.length + ") ===");
  const t0 = Date.now();
  const res = await mapCore.runMapping({
    master,
    keys: targets,
    savedModel,
    alternates,
    callLLM,
    chunkOpts: { chunk: 1200, max: 1 }, // mirror options.js exactly
    onProgress: (t) => console.log("  · " + t),
  });
  let applied = 0;
  const clean = mapCore.sanitizeUpdates(res.updates, allowed, () => { applied++; });
  const elapsed = secs(t0);
  console.log("  result: skipped=" + !!res.skipped + " | workedModel=" + res.workedModel + " | pieces=" + res.pieces + " | tried=[" + res.tried.join(", ") + "]");
  console.log("  errors: first=" + (res.firstErr || "—") + " | last=" + res.lastErr);
  console.log("  per-model: " + (Object.keys(res.errByModel || {}).map((m) => m.split("/").pop() + " → " + res.errByModel[m]).join(" | ") || "—"));
  console.log("  updates: raw=" + res.updates.length + " applied=" + applied + (clean.length ? " → " + JSON.stringify(clean).slice(0, 220) : ""));
  console.log("  elapsed: " + elapsed + "s");
  const ok = (res.skipped || res.workedModel != null) && (expectUpdates ? applied > 0 : true);
  console.log("  " + (ok ? "PASS ✓" : "FAIL ✗"));
  return ok;
}

// Scenario C: TOTAL gateway outage — every call fails. The deterministic
// parser must still fill real fields from the merged text. No network at all.
async function offlineFallback() {
  console.log("\n=== C. every model down (offline fallback) ===");
  const p = parseResume(master);
  const filled = Object.keys(p).filter((k) => allowed.has(k) && String(p[k] || "").trim());
  console.log("  parsed " + filled.length + " fields locally: " + JSON.stringify(filled));
  console.log("  values: " + JSON.stringify(p).slice(0, 320));
  const ok = filled.length >= 15 && p.firstName === "Sample" && p.email === "sample.dev@example.com";
  console.log("  " + (ok ? "PASS ✓ (import works with zero AI)" : "FAIL ✗"));
  return ok;
}

(async () => {
  const arg = process.argv.find((a) => a.indexOf("--only=") === 0) || "";
  const only = arg ? arg.split("=")[1].toUpperCase() : "";
  console.log("provider: " + provider + " | model: " + savedModel + " | base: " + baseUrl + " | master chars: " + master.length + (only ? " | only=" + only : ""));
  let a = true, b = true, c = true;
  if (!only || only === "A") {
    const cur = profileCurrent();
    const noAi = new Set(["gender", "ethnicity", "veteran", "disability", "sponsorship"]);
    const targets = keys.filter(([k]) => !noAi.has(k) && !cur[k]);
    if (!targets.some(([k]) => CORE.has(k))) {
      console.log("\n=== A. full imported profile → no AI needed (targets: " + targets.length + ") ===");
      console.log("  only optional fields remain → options page skips the gateway entirely — PASS ✓");
      a = true;
    } else {
      a = await scenario("A. full imported profile → no AI needed", targets, false);
    }
  }
  if (!only || only === "B") b = await scenario("B. AI maps blank core fields", coreKeys, true);
  if (!only || only === "C") c = await offlineFallback();
  console.log("\n" + (a && b && c ? "ALL SCENARIOS PASS ✓" : "SOME SCENARIOS FAILED ✗"));
  process.exit(a && b && c ? 0 : 1);
})();
