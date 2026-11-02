/* mapCore — the AI resume→profile mapping pipeline, pure and dependency-free.
 * Shared by the options page (window.__OF.mapCore) and Node tests
 * (tools/sim-mapping.js), so the simulator exercises the REAL code path.
 * The caller provides callLLM(modelOrNull, messages, maxTokens) -> {ok, content|error}. */
(function (global) {
  "use strict";

  // System prompt: fixed rules + the field schema (keys and human labels).
  function buildSystem(keys) {
    return (
      "You place resume facts into job-application profile fields. Return ONLY compact JSON, no prose: {\"updates\":[{\"key\":\"<field key>\",\"value\":\"<short plain string>\"}]}. " +
      "Field keys and meanings: " + keys.map(function (k) { return k[0] + " = " + k[1]; }).join("; ") + ". " +
      "Rules: use ONLY facts stated in the text; omit keys the text does not clearly support; keep an existing value unless the text contradicts it; split names correctly (first/middle/last); " +
      "never invent employers, degrees, dates, numbers or certifications. At most 10 updates; each value under 120 chars."
    );
  }

  // Line-aligned chunks. Resume identity/education/current-role facts live at
  // the top; deeper pages only describe history blocks that no profile field
  // captures — so the default cap is deliberately small (≤2 AI calls).
  function chunkText(master, opts) {
    const chunk = (opts && opts.chunk) || 2000;
    const max = (opts && opts.max) || 2;
    const pieces = [];
    let i = 0;
    while (i < master.length && pieces.length < max) {
      let end = Math.min(i + chunk, master.length);
      if (end < master.length) {
        const nl = master.lastIndexOf("\n", end);
        if (nl > i + chunk * 0.5) end = nl;
      }
      pieces.push(master.slice(i, end));
      i = end;
    }
    return pieces;
  }

  function parseJsonLoose(s) {
    if (!s) return null;
    try { return JSON.parse(s); } catch (e) {}
    const m = String(s).match(/\{[\s\S]*\}/);
    if (m) { try { return JSON.parse(m[0]); } catch (e) {} }
    return null;
  }

  // Ladder: last-known-good model → saved model → alternates. A valid answer
  // is any object with an `updates` ARRAY — an empty array means "nothing new"
  // (usually: the profile is already populated) and is a SUCCESS, not failure.
  async function runMapping(args) {
    const master = args.master || "";
    const current = args.current || {};
    const keys = args.keys || [];
    const savedModel = args.savedModel || "";
    const alternates = args.alternates || [];
    const callLLM = args.callLLM;
    const onProgress = args.onProgress || function () {};
    if (typeof callLLM !== "function") throw new Error("runMapping: callLLM is required");

    const pieces = chunkText(master, args.chunkOpts);
    const SYSTEM = buildSystem(keys);
    const updates = [];
    let workedModel = null;
    let lastErr = "no response from model";
    let firstErr = "";
    const tried = [];
    const dead = new Set(); // models that cannot even be fetched this session

    for (let pi = 0; pi < pieces.length; pi++) {
      onProgress("AI mapping part " + (pi + 1) + "/" + pieces.length + " of the merged text… (" + updates.length + " field suggestion(s) so far)");
      if (pieces[pi].length < 200) continue; // skip tiny leftover tails
      const order = [];
      if (workedModel) order.push(workedModel);
      const ladder = [savedModel].concat(alternates);
      for (let li = 0; li < ladder.length; li++) {
        const m = ladder[li];
        if (m && order.indexOf(m) === -1 && !dead.has(m)) order.push(m);
      }
      for (let oi = 0; oi < order.length; oi++) {
        const m = order[oi];
        if (tried.indexOf(m) === -1) tried.push(m);
        const override = m !== savedModel;
        let r;
        try {
          r = await callLLM(override ? m : null, [
            { role: "system", content: SYSTEM },
            {
              role: "user",
              content:
                "Current profile values (JSON): " + JSON.stringify(current) +
                "\n\nMERGED DOCUMENT — PART " + (pi + 1) + "/" + pieces.length + ":\n" + pieces[pi],
            },
          ], override ? 1400 : 1200);
        } catch (e) {
          r = { ok: false, error: String((e && e.message) || e) };
        }
        if (!(r && r.ok && r.content)) {
          lastErr = (r && r.error) || "no response from model";
          if (!firstErr) firstErr = lastErr;
          if (/fetch|network|abort|timeout|timed out|disconn|not found|inference request|unsupported|invalid model/i.test(lastErr)) dead.add(m);
          continue;
        }
        const j = parseJsonLoose(r.content);
        if (j && Array.isArray(j.updates)) {
          for (const u of j.updates) updates.push(u);
          workedModel = m;
          break;
        }
        lastErr = "model answered without mapping JSON";
      }
    }
    return { updates, workedModel, tried, firstErr, lastErr, pieces: pieces.length };
  }

  // Keep only well-formed suggestions for known keys; call apply(key, value)
  // to write them into the form. Returns the sanitized list.
  function sanitizeUpdates(updates, allowed, apply) {
    const out = [];
    for (const u of updates || []) {
      if (!u || !u.key || !allowed.has(u.key) || u.value == null) continue;
      const val = String(u.value).slice(0, 600).trim();
      if (!val) continue;
      out.push({ key: u.key, value: val });
      if (typeof apply === "function") apply(u.key, val);
    }
    return out;
  }

  const mapCore = { buildSystem, chunkText, parseJsonLoose, runMapping, sanitizeUpdates };

  if (typeof module !== "undefined" && module.exports) module.exports = mapCore;
  else {
    const w = global && global.__OF ? global.__OF : (global.__OF = {});
    w.mapCore = mapCore;
  }
})(typeof self !== "undefined" ? self : globalThis);
