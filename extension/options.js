"use strict";

const $ = (id) => document.getElementById(id);

/* ---------- 1. Model selector (key is pre-wired in src/secrets.js) ---------- */
const FREE_CHOICES = [
  // VERIFIED LIVE (Node probe 2026-11: ping + real JSON mapping test) —
  // 9 of the gateway's 14 advertised :free ids currently fail upstream;
  // these four actually answer. Re-check with: node tools/probe-models.js
  "nvidia/nemotron-3.5-super-vl:free",      // fastest correct mapper (2.8s)
  "cohere/north-mini-code:free",            // 2.7s mapper
  "nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free", // 4.2s mapper
  "nvidia/nemotron-3-ultra-550b-a55b:free", // 9.1s mapper
];

async function loadSettings() {
  // Ask the service worker for EFFECTIVE settings (storage merged with the
  // built-in secrets.js defaults) instead of reading raw storage ourselves.
  const eff = await chrome.runtime.sendMessage({ type: "getSettings" }).catch(() => null);
  const s = eff && eff.ok !== false ? eff : {};
  const sel = $("model");
  const current = s.model || FREE_CHOICES[0];

  // populate from the gateway's live free list; fall back to known-good list
  let list = FREE_CHOICES;
  const r = await chrome.runtime.sendMessage({ type: "llmModels" }).catch(() => null);
  if (r && r.ok && Array.isArray(r.free) && r.free.length) {
    list = [...new Set([...r.free, ...FREE_CHOICES])];
  }
  sel.innerHTML = list.map((m) => `<option value="${m}"${m === current ? " selected" : ""}>${m}</option>`).join("");

  if (!list.includes(current)) {
    // saved model vanished from the gateway (renamed/removed) — auto-move to
    // the verified default so form-fills don't post to a dead id
    const st = await chrome.storage.local.get("settings");
    await chrome.storage.local.set({ settings: Object.assign((st && st.settings) || {}, { model: sel.value }) });
    status($("connStatus"), "Saved model no longer on the gateway → auto-switched to " + sel.value, true);
  }

  sel.onchange = async () => {
    const { settings: st } = await chrome.storage.local.get("settings");
    await chrome.storage.local.set({ settings: Object.assign(st || {}, { model: sel.value }) });
    status($("connStatus"), "Saved ✓ " + sel.value, true);
  };
  if (s.apiKey) {
    status($("connStatus"), "Key: built-in ✓ — model saved automatically.", true);
  } else {
    status($("connStatus"), "No API key found — add one in extension/src/secrets.js.", false);
  }
}

function status(el, text, ok) {
  el.textContent = text;
  el.className = "status " + (ok === true ? "ok" : ok === false ? "err" : "");
}

/* ---------- 1b. Live model test — direct fetch, NOT via the service worker ---
 * Proves the gateway/key/network in-page. If these are green but mapping still
 * fails, the problem is in the SW path; if red, it's the gateway. */
$("testModels").onclick = async () => {
  const out = $("testResults"), btn = $("testModels");
  if (btn.disabled) return;
  btn.disabled = true;
  const lines = [];
  const render = () => (out.textContent = lines.join("\n"));
  const s = await chrome.runtime.sendMessage({ type: "getSettings" }).catch(() => null);
  const base = ((s && s.baseUrl) || "https://api.cline.bot/api/v1").replace(/\/+$/, "");
  const key = (s && s.apiKey) || "";
  const models = [...new Set([$("model").value, ...FREE_CHOICES])].filter(Boolean);
  lines.push("Gateway: " + base + (key ? " · key present ✓" : " · NO KEY ✗"));
  for (const m of models) {
    lines.push("⏳ " + m + " …"); render();
    const t0 = performance.now();
    try {
      const r = await fetch(base + "/chat/completions", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: "Bearer " + key },
        body: JSON.stringify({
          model: m,
          messages: [{ role: "user", content: "Reply with exactly: PONG" }],
          temperature: 0,
          max_tokens: 256,
        }),
      });
      const txt = await r.text();
      let j = null; try { j = JSON.parse(txt); } catch {}
      const inner = j && j.data ? j.data : j;
      const ch = inner && inner.choices && inner.choices[0];
      const content = ch && ch.message && String(ch.message.content || "").trim();
      const secs = ((performance.now() - t0) / 1000).toFixed(1);
      if (j && j.error) throw new Error(String(j.error.message || JSON.stringify(j.error)).slice(0, 120));
      if (!r.ok) throw new Error("HTTP " + r.status + " " + txt.slice(0, 80));
      if (!content) throw new Error("HTTP " + r.status + " but model returned empty content");
      lines[lines.length - 1] = "✓ " + m + " — " + secs + "s — " + content.slice(0, 24).replace(/\s+/g, " "); render();
    } catch (e) {
      lines[lines.length - 1] = "✗ " + m + " — " + String(e && e.message ? e.message : e).slice(0, 120); render();
    }
  }
  btn.disabled = false;
};

/* ---------- 2. Profile ---------- */
const PROFILE_FIELDS_JSON = [
  ["firstName", "First Name"], ["lastName", "Last Name"], ["fullName", "Full Name"],
  ["preferredName", "Preferred Name"], ["email", "Email"], ["phone", "Phone"],
  ["phoneCode", "Phone country code (e.g. +91 — auto-formats phone fields that require it, fills country-code dropdowns)"],
  ["birthday", "Birthday (MM/DD/YYYY)"],
  ["address1", "Address"], ["address2", "Address 2"], ["city", "City"],
  ["state", "State / Province"], ["zip", "Postal Code"], ["country", "Country"],
  ["linkedin", "LinkedIn URL"], ["github", "GitHub URL"], ["portfolio", "Portfolio"], ["website", "Website"],
  ["school", "School"], ["degree", "Highest Degree"], ["major", "Major"],
  ["gradYear", "Graduation Year"], ["gradMonth", "Graduation Month"], ["gpa", "GPA"],
  ["currentCompany", "Current Company"], ["currentTitle", "Current Role"],
  ["yearsExperience", "Years of Experience"], ["skills", "Skills (comma-separated)"],
  ["workCountries", "Countries you're allowed to work in (comma-separated — e.g. United States, India)"],
  ["sponsorship", "Needs sponsorship? (yes/no — leave blank and OpenFill answers per-country from the work-countries list)"],
  ["gender", "Gender"], ["ethnicity", "Ethnicity"], ["veteran", "Veteran status (yes/no)"], ["disability", "Disability status (yes/no)"],
];

async function loadProfile() {
  const { profile } = await chrome.storage.local.get("profile");
  const p = profile || {};
  const grid = $("profileGrid");
  grid.innerHTML = PROFILE_FIELDS_JSON.map(
    ([k, label]) =>
      `<div><label for="pf_${k}">${label}</label><input id="pf_${k}" type="text" value="${(p[k] || "").replace(/"/g, "&quot;")}" /></div>`
  ).join("");
  // resume text
  $("resumeText").value = (p.resumeText || "");
  // answers
  const { answers } = await chrome.storage.local.get("answers");
  renderAnswers(answers || {});
  // categories
  const { fillCategories } = await chrome.storage.local.get("fillCategories");
  renderCats(fillCategories || {});
  // resume file state
  const { resumeFiles } = await chrome.storage.local.get("resumeFiles");
  const rf = resumeFiles || {};
  const newest = Object.entries(rf).sort((a, b) => (b[1].savedAt || "").localeCompare(a[1].savedAt || ""))[0];
  $("resumeState").textContent = newest ? "Attached file: " + newest[1].name : "No file attached yet.";
}

$("saveProfile").onclick = async () => {
  const profile = {};
  for (const [k] of PROFILE_FIELDS_JSON) profile[k] = $("pf_" + k).value.trim();
  profile.resumeText = $("resumeText").value;
  // persist answers + category toggles in the same click
  const answers = {};
  for (const div of $("answersGrid").children) {
    const k = div.querySelector(".a-key").value.trim();
    const v = div.querySelector(".a-val").value.trim();
    if (k) answers[k] = v;
  }
  await chrome.storage.local.set({ profile, answers, fillCategories: readCats() });
  status($("profileStatus"), "Saved profile, answers and categories.", true);
};

$("exportProfile").onclick = async () => {
  const { profile } = await chrome.storage.local.get("profile");
  const blob = new Blob([JSON.stringify({ profile: profile || {} }, null, 2)], { type: "application/json" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = "openfill-profile.json";
  a.click();
};

$("importProfile").onchange = async (e) => {
  const f = e.target.files[0];
  if (!f) return;
  try {
    const raw = await f.text();
    if (/^\s*PK/.test(raw)) throw new Error('that file is a .docx/zip — use it in "Resume file" above; here you need a JSON profile (sample-test-profile.json or an exported profile)');
    if (/^\s*</.test(raw)) throw new Error("that file is HTML/XML, not JSON");
    const j = JSON.parse(raw);
    const p = j.profile || j;
    for (const [k] of PROFILE_FIELDS_JSON) if (p[k] !== undefined) $("pf_" + k).value = p[k];
    if (p.resumeText) $("resumeText").value = p.resumeText;
    $("saveProfile").click();
    status($("profileStatus"), "Imported.", true);
  } catch (err) {
    status($("profileStatus"), "Import failed: " + (err && err.message ? err.message : String(err)), false);
  }
};

/* ---------- 3b. Multiple resumes + cover letters → ONE master text ---------- */
/* Upload every resume/cover letter at once. Each file is extracted locally,
 * stored for auto-attach, then MERGED deterministically: unique lines across
 * all files, first occurrence wins — instant, no AI in the dedupe loop, and it
 * can't hallucinate. Fill time stays flat: downstream AI always reads the ONE
 * merged master text, never the whole file pile. */
$("resumeFile").onchange = async (e) => {
  const st = $("resumeState");
  const files = Array.from(e.target.files || []).slice(0, 8);
  if (!files.length) return;
  const zl = window.__OF && window.__OF.ziplite;
  if (!zl) { st.textContent = "Extractor not loaded — chrome://extensions ↻ reload, then pick files again."; return; }

  // 1) extract every file locally (+ store each for auto-attach)
  const got = [];
  for (let i = 0; i < files.length; i++) {
    const f = files[i];
    st.textContent = "Reading " + (i + 1) + "/" + files.length + " — " + f.name + "…";
    try {
      const bytes = new Uint8Array(await f.arrayBuffer());
      let bin = "";
      const chunk = 0x8000;
      for (let j = 0; j < bytes.length; j += chunk) bin += String.fromCharCode.apply(null, bytes.subarray(j, j + chunk));
      chrome.runtime.sendMessage({ type: "saveResumeFile", name: f.name, type: f.type, data: btoa(bin) }, () => void chrome.runtime.lastError);
      const ex = zl.extract(f.name, bytes);
      const cover = /\bcover\b/i.test(f.name);
      got.push(ex.ok ? { name: f.name, cover, text: (ex.text || "").trim() } : { name: f.name, cover, err: ex.msg || "extraction unavailable" });
    } catch (err) {
      got.push({ name: f.name, err: String(err && err.message ? err.message : err).slice(0, 110) });
    }
  }

  // 2) deterministic merge → ONE master text (duplicate lines deleted, first-seen kept)
  const lineKey = (s) => s.replace(/\s+/g, " ").trim().toLowerCase();
  const seen = new Set();
  const lines = [];
  const okNames = [], badNames = [];
  // Resumes first, cover letters last: the master's TOP is what the AI reads,
  // and profile facts (name/contact/education/current role) live on the resume.
  const ordered = got.filter((g) => !g.cover).concat(got.filter((g) => g.cover));
  for (const g of ordered) {
    if (g.err || !g.text || g.text.length < 40) badNames.push("⚠ " + g.name + (g.err ? " (" + g.err.slice(0, 80) + ")" : ""));
    else okNames.push(g.name + (g.cover ? " [cover letter]" : " [resume]"));
    for (const raw of (g.text || "").split(/\r?\n/)) {
      const k = lineKey(raw);
      if (!k) continue;
      if (seen.has(k)) continue;
      seen.add(k);
      lines.push(raw.trimEnd());
    }
  }
  let master = lines.join("\n").trim();
  if (master.length < 60) {
    $("resumeText").value = "";
    st.textContent = "No readable text extracted from: " + badNames.join(" · ") + " — scanned/image-only PDFs need text pasted manually; try .docx/.doc/.txt or paste below.";
    return;
  }
  $("resumeText").value = master;
  st.textContent = okNames.join(" · ") + (badNames.length ? " · " + badNames.join(" · ") : "") + " → merged & deduped into ONE text, " + master.length + " chars. Cleaning up with AI…";

  // 3) optional AI cleanup — may ONLY flag whole lines to delete (verbatim
  //    junk/artifacts), never rewrite, so nothing can be truncated away.
  //    Non-blocking: failure keeps the deterministic master as-is.
  try {
    const r = await chrome.runtime.sendMessage({
      type: "llmChat",
      messages: [
        { role: "system", content: "You find junk lines in a merged resume text (page artifacts, repeated headers/footers, leftover file names). Return ONLY compact JSON: {\"remove\":[\"<exact text of one whole line>\"]}. At most 25 lines. NEVER remove a line that contains a name, title, employer, school, date, number, email/phone/URL, or skill. If nothing qualifies, return {\"remove\":[]}." },
        { role: "user", content: master.slice(0, 9000) },
      ],
      temperature: 0,
      maxTokens: 500,
      timeoutMs: 12000, // optional cleanup must never delay the import for 45s
    });
    const j = parseJsonLoose(r && r.ok ? r.content : "");
    const kill = new Set(((j && j.remove) || []).slice(0, 25).map((x) => lineKey(String(x))));
    if (kill.size) master = master.split("\n").filter((l) => !kill.has(lineKey(l))).join("\n");
  } catch {}
  $("resumeText").value = master;

  // 4) THE AI DECIDES WHERE THE DATA LANDS — chunked mapping + model fallback.
  //    The "empty response content" gateway error happens when a reasoning
  //    model burns max_tokens on hidden reasoning. Small chunks per call keep
  //    reasoning short; if the saved model still returns empty, each call can
  //    override the model and retry on alternate :free models.
  window.__OF_MASTER = master;
  $("retryMapping").dataset.files = String(okNames.length);
  await mapMasterIntoProfile(master, okNames.length, st);
};

/* Map the saved master resume text into profile fields. Kept separate from the
 * file picker so the Retry button can re-run it WITHOUT re-picking files. */
async function mapMasterIntoProfile(master, fileCount, st) {
  const retryBtn = $("retryMapping");
  retryBtn.style.display = "none"; // only offered again if this run fails

  const keys = PROFILE_FIELDS_JSON.filter(([k]) => k !== "resumeText");
  const allowed = new Set(keys.map(([k]) => k));

  // 0) Guaranteed local pass — the free gateway can be down entirely, so fill
  //    BLANK fields from facts literally present in the merged text. Existing
  //    values are never overwritten; the AI pass below can add/refine.
  let localFilled = 0;
  const local = window.__OF && window.__OF.parseResume ? window.__OF.parseResume(master) : {};
  for (const [k] of keys) {
    const v = local[k];
    if (!v || !allowed.has(k)) continue;
    const el = $("pf_" + k);
    if (el && !el.value.trim()) { el.value = String(v).slice(0, 600); localFilled++; }
  }

  // Only BLANK fields are targets. A fully populated profile needs no AI call
  // at all — this is the case that used to report a false "AI mapping failed".
  // EEO/veteran/disability and sponsorship are NEVER inferred by AI: they use
  // the explicit "No" default and the per-country sponsorship logic instead.
  const NO_AI_KEYS = new Set(["gender", "ethnicity", "veteran", "disability", "sponsorship"]);
  const targets = keys.filter(([k]) => {
    if (NO_AI_KEYS.has(k)) return false;
    const el = $("pf_" + k);
    return el && !el.value.trim();
  });

  const mergedNote = "All duplicate lines across files were deleted; the merged master (" + master.length + " chars) is saved below.";
  const localNote = localFilled ? " · filled " + localFilled + " field(s) locally from resume facts" : "";
  const headNote =
    (fileCount ? "✓ " + fileCount + " file(s) merged, duplicates removed → " : "✓ ") +
    master.length + " chars master text" + localNote;

  // AI is only worth calling when a CORE field is still blank. If everything
  // important is already covered (typical after importing a full profile, or
  // after the local parser ran), skip the gateway entirely — no false failures.
  const CORE_KEYS = new Set([
    "firstName", "lastName", "fullName", "email", "phone", "city", "country",
    "school", "degree", "major", "gradYear", "currentCompany", "currentTitle",
    "skills", "linkedin", "github",
  ]);
  if (!targets.some(([k]) => CORE_KEYS.has(k))) {
    st.textContent =
      headNote +
      (targets.length
        ? " · profile already complete (only " + targets.length + " optional field(s) blank) — no AI needed. Review and Save profile."
        : " · profile already complete — nothing left for AI. Review and Save profile.");
    return;
  }

  const savedModel = ($("model").value || "").trim();
  // Verified-working :free models first (probed live); unvetted live-list ids
  // go last because the gateway advertises ids its own upstream can't serve.
  const curated = [
    "nvidia/nemotron-3.5-super-vl:free",      // fastest healthy mapper (live probe)
    "cohere/north-mini-code:free",
    "nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free",
    "nvidia/nemotron-3-ultra-550b-a55b:free", // strong, but its upstream goes down for hours
  ].filter((m) => m !== savedModel);
  let live = [];
  try {
    const lm = await chrome.runtime.sendMessage({ type: "llmModels" });
    if (lm && lm.ok && Array.isArray(lm.free)) live = lm.free.filter((id) => id && id !== savedModel).slice(0, 3);
  } catch {}
  const alternates = curated.concat(live.filter((id) => !curated.includes(id))).slice(0, 4);

  // The whole pipeline lives in src/mapCore.js so Node simulation exercises
  // the EXACT same chunking, ladder, and success rules as this page.
  const mc = window.__OF && window.__OF.mapCore;
  if (!mc) {
    st.textContent = "Mapping module missing — reload the extension (chrome://extensions ↻) and retry.";
    retryBtn.style.display = "";
    return;
  }

  const callLLM = (model, messages, maxTokens, timeoutMs) =>
    chrome.runtime.sendMessage({
      type: "llmChat", model: model || undefined, messages, temperature: 0, maxTokens, timeoutMs,
      noFallback: true, // mapCore owns the model ladder
    });

  st.textContent = "AI mapping " + master.length + " chars of merged text into profile fields…";
  let res;
  try {
    res = await mc.runMapping({
      master,
      keys: targets,
      savedModel,
      alternates,
      callLLM,
      // Compact target schema + the top ~1,200 chars: the shape that answers
      // in 4–6s on every healthy free model. One attempt per model.
      chunkOpts: { chunk: 1200, max: 1 },
      onProgress: (txt) => { st.textContent = txt; },
    });
  } catch (e) {
    st.textContent = "AI mapping crashed: " + String((e && e.message) || e) + " — retry below.";
    retryBtn.style.display = "";
    return;
  }

  let applied = 0;
  const targetAllowed = new Set(targets.map(([k]) => k)); // only asked-for keys
  const clean = mc.sanitizeUpdates(res.updates, targetAllowed, (k, v) => {
    const el = $("pf_" + k);
    if (el) { el.value = v; applied++; }
  });

  if (res.workedModel) {
    st.textContent =
      headNote +
      " · mapped via " + res.workedModel +
      (applied
        ? " · AI pre-filled " + applied + " field(s) — review the changed inputs, then click Save profile."
        : " · model answered ✓ — no additional fields found. Review and Save profile if needed.") +
      (res.updates.length > clean.length ? " (" + (res.updates.length - clean.length) + " suggestion(s) skipped: unknown/empty key)" : "");
  } else {
    const detail = (res.tried || []).slice(0, 3).map((m) => {
      const short = String(m).split("/").pop();
      return short + ": " + String((res.errByModel && res.errByModel[m]) || "?").slice(0, 70);
    }).join(" · ");
    st.textContent =
      mergedNote +
      " — AI mapping failed on " + (res.tried || []).length + " model(s) — " + detail + ". " +
      (localFilled
        ? localFilled + " field(s) were filled locally from explicit resume facts — review them, then Save profile. "
        : "The text is saved and Save profile still works. ") +
      "Click Retry AI mapping to try the gateway again (free endpoints are flaky).";
    retryBtn.style.display = "";
  }
}

/* Retry mapping against the stored master text — no need to re-pick files. */
$("retryMapping").onclick = async () => {
  const btn = $("retryMapping");
  const st = $("resumeState");
  const master = ($("resumeText").value || "").trim() || window.__OF_MASTER || "";
  if (!master || master.length < 60) {
    st.textContent = "No merged resume text stored — pick your files again.";
    return;
  }
  btn.disabled = true;
  btn.textContent = "⏳ Retrying…";
  try {
    await mapMasterIntoProfile(master, Number(btn.dataset.files || 0), st);
  } finally {
    btn.disabled = false;
    btn.textContent = "🔁 Retry AI mapping";
  }
};

function parseJsonLoose(s) {
  if (!s) return null;
  try { return JSON.parse(s); } catch {}
  const m = s.match(/\{[\s\S]*\}/);
  if (m) { try { return JSON.parse(m[0]); } catch {} }
  return null;
}

/* ---------- 4. Saved answers ---------- */
function renderAnswers(obj) {
  const grid = $("answersGrid");
  grid.innerHTML = "";
  for (const [k, v] of Object.entries(obj)) grid.appendChild(answerRow(k, v));
}
function answerRow(k = "", v = "") {
  const div = document.createElement("div");
  div.innerHTML = `<input class="a-key" type="text" placeholder="match text (e.g. why us)" value="${k.replace(/"/g, "&quot;")}" /><input class="a-val" type="text" placeholder="saved answer" value="${v.replace(/"/g, "&quot;")}" />`;
  div.classList.add("card");
  div.style.padding = "8px";
  return div;
}
$("addAnswer").onclick = () => $("answersGrid").appendChild(answerRow());

/* ---------- 5. Categories ---------- */
const CATS = [
  ["personal", "Personal"], ["location", "Location"], ["links", "Social & Links"],
  ["education", "Education"], ["experience", "Experience"], ["workauth", "Work Authorization"].slice(0), ["eeo", "Demographic (EEO)"],
];
function renderCats(state) {
  $("catGrid").innerHTML = CATS.map(([id, label]) =>
    `<div class="cat"><input type="checkbox" id="cat_${id}" ${state[id] !== false ? "checked" : ""} style="width:auto" /><label for="cat_${id}" style="margin:0">${label}</label></div>`
  ).join("");
}
function readCats() {
  const out = {};
  for (const [id] of CATS) out[id] = $("cat_" + id).checked;
  return out;
}

async function loadAll() {
  await loadSettings();
  await loadProfile();
}

loadAll();
