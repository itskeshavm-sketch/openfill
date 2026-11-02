/* mapCore — the AI resume→profile mapping pipeline, pure and dependency-free.
 * Shared by the options page (window.__OF.mapCore) and Node tests
 * (tools/sim-mapping.js), so the simulator exercises the REAL code path.
 * The caller provides callLLM(modelOrNull, messages, maxTokens) -> {ok, content|error}. */
(function (global) {
  "use strict";

  // System prompt: fixed rules + a TERSE key schema. Measured live: the old
  // 1,573-char schema made every healthy free model return HTTP 500 "empty
  // response content"; a compact schema + ~1,200 chars answers in 4–6s.
  const SHORT_LABELS = {
    firstName: "first name", lastName: "last name", fullName: "full name", preferredName: "preferred name",
    email: "email", phone: "phone", phoneCode: "phone country code",
    birthday: "birthday", address1: "address line 1", address2: "address line 2",
    city: "city", state: "state/province", zip: "postal code", country: "country",
    linkedin: "LinkedIn URL", github: "GitHub URL", portfolio: "portfolio URL", website: "website URL",
    school: "school", degree: "degree", major: "major", gradYear: "graduation year", gradMonth: "graduation month", gpa: "GPA",
    currentCompany: "current employer", currentTitle: "current job title", yearsExperience: "years of experience",
    skills: "skills", workCountries: "countries allowed to work in", sponsorship: "needs sponsorship yes/no",
    gender: "gender", ethnicity: "ethnicity", veteran: "veteran yes/no", disability: "disability yes/no",
  };
  function shortLabel(key, label) {
    if (SHORT_LABELS[key]) return SHORT_LABELS[key];
    return String(label || key).split(/[(:—]/)[0].replace(/\s+/g, " ").trim().slice(0, 30);
  }

  function buildSystem(keys) {
    return (
      "You fill job-application profile fields from resume text. Return ONLY JSON: " +
      '{"updates":[{"key":"<key>","value":"<short text>"}]}. ' +
      "Keys: " + keys.map(function (k) { return k[0] + "=" + shortLabel(k[0], k[1]); }).join("; ") + ". " +
      "Use ONLY facts stated in the text; omit unsupported keys; at most 10 updates; values under 120 chars."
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

  // Compact variant for retries: the big schema prompt + profile JSON can
  // overwhelm some free models ("empty response content"); a minimal request
  // with just the keys reliably gets an answer (verified by live probes).
  function buildCompactSystem(keys) {
    return (
      "Return ONLY compact JSON: {\"updates\":[{\"key\":\"<field>\",\"value\":\"<value>\"}]}. " +
      "Allowed keys: " + keys.map(function (k) { return k[0]; }).join(", ") + ". " +
      "Use only facts stated in the text; omit anything unsupported; at most 10 updates; values under 120 chars."
    );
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
    const deadlineMs = args.deadlineMs || 120000;
    const started = Date.now();
    if (typeof callLLM !== "function") throw new Error("runMapping: callLLM is required");
    // Caller passes only fields that are still BLANK. Nothing to map is a
    // successful no-op — never call the gateway just to hear "nothing new".
    if (!keys.length) {
      return { updates: [], workedModel: null, skipped: true, tried: [], errByModel: {}, firstErr: "", lastErr: "", pieces: 0 };
    }

    const pieces = chunkText(master, args.chunkOpts);
    const SYSTEM = buildSystem(keys);
    const COMPACT = buildCompactSystem(keys);
    const updates = [];
    let workedModel = null;
    let lastErr = "no response from model";
    let firstErr = "";
    const tried = [];
    const errByModel = {};
    const dead = new Set();      // unreachable this session (fetch/not-found/network)
    const compactFirst = new Set(); // models that answered only the compact prompt

    // Measured gateway behavior (2026-11): broken :free ids return HTTP 500
    // {"error":"empty response content"} in 1–3s, so retrying them with a
    // smaller prompt is pointless. "failed to fetch" / not-found are permanent
    // for the session. Timeouts are slow, not dead — never mark them dead.
    const DEAD_RE = /fetch failed|failed to fetch|network|disconn|not found|inference request|unsupported|invalid model/i;
    const RETRYABLE_RE = /empty response content/i;
    const SLOW_RE = /timed out|timeout/i;
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

    const attempt = async (model, messages, maxTokens, timeoutMs) => {
      try {
        return await callLLM(model, messages, maxTokens, timeoutMs);
      } catch (e) {
        return { ok: false, error: String((e && e.message) || e) };
      }
    };

    for (let pi = 0; pi < pieces.length; pi++) {
      if (Date.now() - started >= deadlineMs) {
        lastErr = lastErr === "no response from model" ? "time budget exhausted" : lastErr;
        break;
      }
      onProgress("AI mapping part " + (pi + 1) + "/" + pieces.length + " of the merged text… (" + updates.length + " field suggestion(s) so far)");
      if (pieces[pi].length < 200) continue; // skip tiny leftover tails

      const order = [];
      if (workedModel) order.push(workedModel);
      const ladder = [savedModel].concat(alternates);
      for (let li = 0; li < ladder.length; li++) {
        const m = ladder[li];
        if (m && order.indexOf(m) === -1) order.push(m);
      }

      const userFull = "RESUME TEXT:\n" + pieces[pi];
      const userCompact = "RESUME TEXT:\n" + String(pieces[pi]).slice(0, 1200);

      // One call. Returns { status: "ok" (with updates) | "prose" | "retryable"
      // | "slow" | "dead" | "error" }.
      const tryOne = async (m, useCompact) => {
        const override = m !== savedModel;
        const remaining = deadlineMs - (Date.now() - started);
        if (remaining < 5000) return { status: "slow", error: "time budget exhausted" };
        const t0 = Date.now();
        const r = await attempt(
          override ? m : null,
          useCompact
            ? [{ role: "system", content: COMPACT }, { role: "user", content: userCompact }]
            : [{ role: "system", content: SYSTEM }, { role: "user", content: userFull }],
          700,
          Math.min(45000, remaining)
        );
        const secs = " (" + ((Date.now() - t0) / 1000).toFixed(1) + "s)";
        if (r && r.ok && r.content) {
          const j = parseJsonLoose(r.content);
          // An EMPTY updates array is a VALID answer: the profile already
          // covers these facts. Never treat it as a failure.
          if (j && Array.isArray(j.updates)) return { status: "ok", updates: j.updates };
          lastErr = "model answered without mapping JSON";
          errByModel[m] = lastErr + secs;
          return { status: "prose" };
        }
        const err = (r && r.error) || "no response from model";
        lastErr = err;
        if (!firstErr) firstErr = err;
        errByModel[m] = err + secs;
        if (DEAD_RE.test(err)) { dead.add(m); return { status: "dead", error: err }; }
        if (SLOW_RE.test(err)) return { status: "slow", error: err };
        if (RETRYABLE_RE.test(err)) return { status: "retryable", error: err };
        return { status: "error", error: err };
      };

      // Two passes: pass 2 waits a moment and retries ONLY gateway hiccups
      // ("empty response content"), which are often transient under load.
      const statusByModel = new Map();
      let chunkDone = false;
      let timeUp = false;
      for (let pass = 0; pass < 2 && !chunkDone && !timeUp; pass++) {
        if (pass === 1) {
          let anyRetryable = false;
          statusByModel.forEach((v) => { if (v === "retryable") anyRetryable = true; });
          if (!anyRetryable) break;
          await sleep(1500);
        }
        for (let oi = 0; oi < order.length; oi++) {
          const m = order[oi];
          if (dead.has(m)) continue;
          if (pass === 1 && statusByModel.get(m) !== "retryable") continue;
          if (tried.indexOf(m) === -1) tried.push(m);
          if (Date.now() - started >= deadlineMs) { timeUp = true; break; }

          // Prefer the compact prompt only for models that needed it before.
          let res = await tryOne(m, compactFirst.has(m));
          if (res.status === "ok") {
            for (const u of res.updates) updates.push(u);
            workedModel = m;
            chunkDone = true;
            break;
          }
          // The model answered in prose (or only with reasoning): retry once
          // with the compact prompt to force machine-readable JSON.
          if (res.status === "prose") {
            res = await tryOne(m, true);
            if (res.status === "ok") {
              for (const u of res.updates) updates.push(u);
              workedModel = m;
              compactFirst.add(m);
              chunkDone = true;
              break;
            }
          }
          statusByModel.set(m, res.status);
        }
      }
      if (timeUp) {
        lastErr = lastErr === "no response from model" ? "time budget exhausted" : lastErr;
        break;
      }
    }
    return { updates, workedModel, tried, errByModel, firstErr, lastErr, pieces: pieces.length };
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

  const mapCore = { buildSystem, buildCompactSystem, chunkText, parseJsonLoose, runMapping, sanitizeUpdates };

  if (typeof module !== "undefined" && module.exports) module.exports = mapCore;
  else {
    const w = global && global.__OF ? global.__OF : (global.__OF = {});
    w.mapCore = mapCore;
  }
})(typeof self !== "undefined" ? self : globalThis);
