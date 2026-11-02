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
  for (const g of got) {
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
    st.textContent = "No readable text extracted from: " + badNames.join(" · ") + " — PDFs can't be text-extracted here; pick .docx/.doc/.txt files or paste the text below.";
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
  const keys = PROFILE_FIELDS_JSON.filter(([k]) => k !== "resumeText");
  const allowed = new Set(keys.map(([k]) => k));
  const current = {};
  for (const [k] of keys) { const v = $("pf_" + k).value.trim(); if (v) current[k] = v; }

  const savedModel = ($("model").value || "").trim();
  // Verified-working :free models first (probed live); unvetted live-list ids
  // go last because the gateway advertises ids its own upstream can't serve.
  const curated = [
    "cohere/north-mini-code:free",
    "nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free",
    "nvidia/nemotron-3-ultra-550b-a55b:free",
  ].filter((m) => m !== savedModel);
  let live = [];
  try {
    const lm = await chrome.runtime.sendMessage({ type: "llmModels" });
    if (lm && lm.ok && Array.isArray(lm.free)) live = lm.free.filter((id) => id && id !== savedModel).slice(0, 3);
  } catch {}
  const alternates = curated.concat(live.filter((id) => !curated.includes(id))).slice(0, 4);

  // small line-aligned chunks, ≤12k chars total mapped
  const pieces = [];
  {
    const CHUNK = 2000, MAX = 6;
    let i = 0;
    while (i < master.length && pieces.length < MAX) {
      let end = Math.min(i + CHUNK, master.length);
      if (end < master.length) { const nl = master.lastIndexOf("\n", end); if (nl > i + CHUNK * 0.5) end = nl; }
      pieces.push(master.slice(i, end));
      i = end;
    }
  }

  const SYSTEM =
    "You place resume facts into job-application profile fields. Return ONLY compact JSON, no prose: {\"updates\":[{\"key\":\"<field key>\",\"value\":\"<short plain string>\"}]}. " +
    "Field keys and meanings: " + keys.map(([k, label]) => k + " = " + label).join("; ") + ". " +
    "Rules: use ONLY facts stated in the text; omit keys the text does not clearly support; keep an existing value unless the text contradicts it; split names correctly (first/middle/last); " +
    "never invent employers, degrees, dates, numbers or certifications. At most 10 updates; each value under 120 chars.";

  const updates = [];
  let workedModel = null;
  let lastErr = "no response from model";
  let firstErr = "";
  const tried = new Set();
  const dead = new Set(); // models that cannot even be fetched this session
  for (let pi = 0; pi < pieces.length; pi++) {
    st.textContent = "AI mapping part " + (pi + 1) + "/" + pieces.length + " of the merged text… (" + updates.length + " field suggestion(s) so far)";
    if (pieces[pi].length < 200) continue; // skip tiny leftover tails
    // ladder: the model that worked last goes first, then the saved model,
    // then curated + live alternate :free models (fetch-failed ones skipped)
    const order = [];
    if (workedModel) order.push(workedModel);
    for (const m of [savedModel, ...alternates]) if (m && !order.includes(m) && !dead.has(m)) order.push(m);
    for (const m of order) {
      tried.add(m);
      const override = m !== savedModel;
      const r = await chrome.runtime.sendMessage({
        type: "llmChat",
        model: override ? m : undefined,
        messages: [
          { role: "system", content: SYSTEM },
          { role: "user", content: "Current profile values (JSON): " + JSON.stringify(current) + "\n\nMERGED DOCUMENT — PART " + (pi + 1) + "/" + pieces.length + ":\n" + pieces[pi] },
        ],
        temperature: 0,
        maxTokens: override ? 1400 : 1200,
      });
      if (!(r && r.ok && r.content)) {
        lastErr = (r && r.error) || "no response from model";
        if (!firstErr) firstErr = lastErr;
        if (/fetch|network|abort|timeout|timed out|disconn|not found|inference request|unsupported|invalid model/i.test(lastErr)) dead.add(m); // reliably broken — stop offering it
        continue;
      }
      const j = parseJsonLoose(r.content);
      if (j && Array.isArray(j.updates) && j.updates.length) {
        updates.push(...j.updates);
        workedModel = m;
        break;
      }
      lastErr = "model answered without mapping JSON";
    }
  }

  let applied = 0;
  for (const u of updates) {
    if (!u || !allowed.has(u.key) || u.value == null) continue;
    const el = $("pf_" + u.key);
    if (!el) continue;
    const val = String(u.value).slice(0, 600).trim();
    if (!val) continue;
    el.value = val;
    applied++;
  }
  const mergedNote = "All duplicate lines across files were deleted; the merged master (" + master.length + " chars) is saved below.";
  if (workedModel || applied) {
    st.textContent =
      "✓ " + okNames.length + " file(s) merged, duplicates removed → " + master.length + " chars master text" +
      " · mapped via " + (workedModel || savedModel) +
      (applied ? " · AI pre-filled " + applied + " field(s) — review the changed inputs, then click Save profile." : " · no field changes suggested — review and Save profile.") +
      (updates.length > applied ? " (a few suggestions skipped: unknown/empty)" : "");
  } else {
    const errDetail = firstErr && firstErr !== lastErr ? firstErr + " → then: " + lastErr : lastErr;
    st.textContent =
      mergedNote +
      " — but AI mapping failed with " + tried.size + " model(s) tried" + (tried.size ? " [" + Array.from(tried).slice(0, 4).join(", ") + "]" : "") + ": " + errDetail +
      ". You can still Save profile and Fill-with-AI on real forms (answers are grounded in this text) — or retry; empty responses are often transient.";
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
