/* Quick live health check for every advertised :free model.
 * One tiny request each (max_tokens 80, 20s timeout) — low load, fast.
 * Run: node tools/probe-quick.js */
const fs = require("fs");
const path = require("path");

const root = path.join(__dirname, "..");
const s = fs.readFileSync(path.join(root, "extension/src/secrets.js"), "utf8");
const base = s.match(/baseUrl:\s*"([^"]+)"/)[1].replace(/\/+$/, "");
const key = s.match(/apiKey:\s*"([^"]+)"/)[1];

async function ping(model) {
  const t0 = Date.now();
  const c = new AbortController();
  const to = setTimeout(() => c.abort(), 20000);
  try {
    const r = await fetch(base + "/chat/completions", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + key },
      body: JSON.stringify({
        model,
        messages: [{ role: "user", content: "Reply with exactly: PONG" }],
        temperature: 0,
        max_tokens: 80,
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
    if (content) return "✓ " + secs + "s — " + content.slice(0, 30).replace(/\s+/g, " ");
    if (j && j.error) return "✗ " + secs + "s — " + String(j.error.message || JSON.stringify(j.error)).slice(0, 80);
    return "✗ " + secs + "s — HTTP " + r.status + " empty (finish=" + (ch && ch.finish_reason) + ")";
  } catch (e) {
    if (e && e.name === "AbortError") return "✗ timed out 20s";
    return "✗ " + String(e.message || e).slice(0, 80);
  } finally {
    clearTimeout(to);
  }
}

(async () => {
  const r = await fetch(base + "/models", { headers: { Authorization: "Bearer " + key } });
  const j = await r.json();
  const all = ((j && (j.data || j.models)) || []).map((m) => m.id).filter(Boolean);
  const free = all.filter((id) => id.endsWith(":free"));
  console.log("advertised :free =", free.length);
  for (const m of free) console.log(m.padEnd(58), await ping(m));
})();
