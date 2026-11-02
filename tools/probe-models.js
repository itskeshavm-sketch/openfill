/* Live-probe the Cline gateway: which :free models actually ANSWER?
 * Runs a tiny ping and a tiny mapping-style JSON task per model.
 * Run: node tools/probe-models.js   (requirement: local secrets.js) */
const fs = require("fs");
const path = require("path");

const secrets = String(fs.readFileSync(path.join(__dirname, "../extension/src/secrets.js"), "utf8"));
const baseUrl = secrets.match(/baseUrl:\s*"([^"]+)"/)[1];
const apiKey = secrets.match(/apiKey:\s*"([^"]+)"/)[1];
console.log("gateway:", baseUrl);

const MODELS = [
  "nvidia/nemotron-3.5-super-v1.5:free", // phantom id from the failed run — diagnose
  "recursive/flint-v1.0:free",
  "xingchen-agi/xing4.0-29b-a4b:free",
  "nvidia/nemotron-3.5-super-vl:free",
  "dots-studio/dots-3-note-preview:free",
  "liquid/lfm-2.5-2.6b:free",
  "nvidia/nemotron-3.5-lightning:free",
  "thinkingmachines/inkling-small:free",
  "thinkingmachines/inkling:free",
  "cohere/north-mini-code:free",
  "nvidia/nemotron-3-ultra-550b-a55b:free",
  "nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free",
  "google/gemma-4-26b-a4b-it:free",
  "google/gemma-4-31b-it:free",
];

const MAP_SYSTEM =
  'You place resume facts into fields. Return ONLY compact JSON: {"updates":[{"key":"<field>","value":"<string>"}]}. Keys: firstName=First Name; lastName=Last Name; email=Email; city=City; school=School; gradYear=Graduation Year.';
const MAP_USER =
  "Current profile values (JSON): {}\n\nRESUME:\nSAMPLE DEV, Senior Software Engineer, Sample Town.\nEmail sample.dev@example.com. B.Tech CS, NIT Sample, 2016.";

async function call(model, messages, maxTokens) {
  const t0 = Date.now();
  try {
    const r = await fetch(baseUrl + "/chat/completions", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + apiKey },
      body: JSON.stringify({ model, messages, temperature: 0, max_tokens: maxTokens }),
    });
    const txt = await r.text();
    const secs = ((Date.now() - t0) / 1000).toFixed(1);
    let j = null;
    try { j = JSON.parse(txt); } catch { return { secs, out: "HTTP " + r.status + " non-JSON: " + txt.slice(0, 90) }; }
    const inner = j && j.data ? j.data : j;
    if (j && j.error) return { secs, out: "ERR: " + String(j.error.message || JSON.stringify(j.error)).slice(0, 100) };
    const ch = inner && inner.choices && inner.choices[0];
    const msg = ch && ch.message;
    const content = msg && String(msg.content || "").trim();
    if (content) return { secs, out: "content ✓ " + content.slice(0, 80) };
    if (msg && msg.reasoning) return { secs, out: "EMPTY content (reasoning present, len " + msg.reasoning.length + ") — model thought, never answered" };
    if (ch && ch.finish_reason) return { secs, out: "EMPTY content (finish_reason=" + ch.finish_reason + ")" };
    return { secs, out: "EMPTY/unknown shape: " + txt.slice(0, 100) };
  } catch (e) {
    return { secs: ((Date.now() - t0) / 1000).toFixed(1), out: "FETCH-FAIL: " + String(e.message || e).slice(0, 80) + (e.cause ? " (cause: " + String(e.cause.message || e.cause).slice(0, 60) + ")" : "") };
  }
}

(async () => {
  for (const m of MODELS) {
    const ping = await call(m, [{ role: "user", content: "Reply with exactly: PONG" }], 60);
    const map = await call(m, [{ role: "system", content: MAP_SYSTEM }, { role: "user", content: MAP_USER }], 700);
    console.log("\n[" + m + "]");
    console.log("  ping:  " + ping.out + "  (" + ping.secs + "s)");
    console.log("  map:   " + map.out + "  (" + map.secs + "s)");
  }
})();
