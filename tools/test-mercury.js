/* Verify Mercury models: does `mercury-decide` support chat completions and
 * the real mapping prompt? Run with the key in the environment:
 *   $env:MERCURY_KEY="..."; node tools/test-mercury.js [model] */
const base = (process.env.MERCURY_BASE || "https://api.inceptionlabs.ai/v1").replace(/\/+$/, "");
const key = process.env.MERCURY_KEY || "";
const models = process.argv.slice(2).length ? process.argv.slice(2) : ["mercury-3", "mercury-decide"];

async function call(model, messages, maxTokens) {
  const t0 = Date.now();
  const c = new AbortController();
  const to = setTimeout(() => c.abort(), 45000);
  try {
    const r = await fetch(base + "/chat/completions", {
      method: "POST",
      headers: { Authorization: "Bearer " + key, "Content-Type": "application/json" },
      body: JSON.stringify({ model, messages, temperature: 0, max_tokens: maxTokens }),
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
    if (content) return "✓ " + secs + "s — " + JSON.stringify(content.slice(0, 120));
    if (j && j.error) return "✗ " + secs + "s — " + JSON.stringify(j.error).slice(0, 160);
    return "✗ " + secs + "s — HTTP " + r.status + " empty (finish=" + (ch && ch.finish_reason) + ")";
  } catch (e) {
    if (e && e.name === "AbortError") return "✗ timed out 45s";
    return "✗ " + String(e.message || e);
  } finally {
    clearTimeout(to);
  }
}

(async () => {
  if (!key) { console.log("MERCURY_KEY not set"); process.exit(1); }
  console.log("base:", base);
  for (const model of models) {
    console.log("\n[" + model + "]");
    console.log("  PONG      ", await call(model, [{ role: "user", content: "Reply with exactly: PONG" }], 50));
    console.log("  mapping   ", await call(model, [
      { role: "system", content: 'You fill job-application profile fields from resume text. Return ONLY JSON: {"updates":[{"key":"<key>","value":"<short text>"}]}. Keys: firstName=first name; lastName=last name; email=email; phone=phone; city=city; school=school; degree=degree; major=major; gradYear=graduation year; currentCompany=current employer; currentTitle=current job title. Use ONLY facts stated in the text; omit unsupported keys; at most 10 updates; values under 120 chars.' },
      { role: "user", content: "RESUME TEXT:\nSAMPLE TESTER\nSupply Chain Transformation and GCC Leadership\nSample Nagar / Sample City, India | +91 55502 12345 | sample.tester@example.com\nMS Industrial Engineering and Operations, Sample Institute Mumbai (now Sample Institute Advanced), 2003\nDirector, Supply Chain Management / CSCO | Dec 2025 - Present" },
    ], 700));
  }
})();
