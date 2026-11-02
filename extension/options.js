"use strict";

const $ = (id) => document.getElementById(id);

/* ---------- 1. AI provider + model -----------------------------------------
 * Two OpenAI-compatible providers are supported and their credentials are
 * stored SEPARATELY (settings.providerConfigs). Switching providers never
 * loses the other key. Mercury 3 is the default; Cline's free models remain
 * selectable. Cline IDs must never reach Inception and vice versa. */
const PR = window.__OF && window.__OF.providers;
const PROVIDERS = (PR && PR.PROVIDERS) || {};
const DEFAULT_PROVIDER = (PR && PR.DEFAULT_PROVIDER) || "mercury";
let SETTINGS = { provider: DEFAULT_PROVIDER, providerConfigs: {} };

function providerMeta(id) {
  return PROVIDERS[id] || { id, label: id, short: id, baseUrl: "", model: "", models: [], keyHint: "" };
}
function providerIds() {
  const ids = Object.keys(PROVIDERS);
  return ids.length ? ids : [DEFAULT_PROVIDER];
}
function currentProvider() {
  const id = $("provider").value;
  return PROVIDERS[id] ? id : (PR ? PR.detectProvider($("baseUrl").value) : id);
}
function providerCurated(id) {
  return (providerMeta(id).models || []).slice();
}

function fillAiFields(id, cfg) {
  const meta = providerMeta(id);
  $("baseUrl").value = (cfg && cfg.baseUrl) || meta.baseUrl || "";
  $("apiKey").value = (cfg && cfg.apiKey) || "";
  $("apiKey").placeholder = meta.keyHint || "Paste your key…";
  $("model").value = (cfg && cfg.model) || meta.model || "";
}

function setProviderOptions(active) {
  $("provider").innerHTML = providerIds()
    .map((id) => `<option value="${id}"${id === active ? " selected" : ""}>${providerMeta(id).label}</option>`)
    .join("");
}

async function fetchLiveModels(id) {
  const r = await chrome.runtime.sendMessage({
    type: "llmModels",
    provider: id,
    baseUrl: $("baseUrl").value.trim(),
    apiKey: $("apiKey").value.trim(),
  }).catch(() => null);
  if (!r || !r.ok) return [];
  const chat = Array.isArray(r.chat) ? r.chat : (Array.isArray(r.models) ? r.models : []);
  return PR ? PR.liveModelsFor(id, chat) : chat;
}

async function refreshModelChoices(id) {
  const live = await fetchLiveModels(id);
  const list = [...new Set([...live, ...providerCurated(id)])];
  $("modelOptions").innerHTML = list.map((m) => `<option value="${m}"></option>`).join("");
  return list;
}

async function loadSettings() {
  // Ask the service worker for EFFECTIVE settings (storage merged with the
  // built-in secrets.js defaults) instead of reading raw storage ourselves.
  const eff = await chrome.runtime.sendMessage({ type: "getSettings" }).catch(() => null);
  SETTINGS = eff && eff.ok !== false ? eff : {};
  if (!SETTINGS.provider) SETTINGS.provider = PR ? PR.detectProvider(SETTINGS.baseUrl) : DEFAULT_PROVIDER;
  if (!PROVIDERS[SETTINGS.provider]) SETTINGS.provider = DEFAULT_PROVIDER;
  const configs = SETTINGS.providerConfigs || {};
  SETTINGS.providerConfigs = configs;

  setProviderOptions(SETTINGS.provider);
  const active = configs[SETTINGS.provider] || {};
  fillAiFields(SETTINGS.provider, {
    baseUrl: active.baseUrl || SETTINGS.baseUrl,
    apiKey: active.apiKey || SETTINGS.apiKey,
    model: active.model || SETTINGS.model,
  });

  $("provider").onchange = async () => {
    const next = $("provider").value;
    const prev = SETTINGS.provider;
    // Preserve exactly what the user typed under the provider they used.
    if (prev && prev !== next) {
      SETTINGS.providerConfigs[prev] = {
        baseUrl: $("baseUrl").value.trim(),
        apiKey: $("apiKey").value.trim(),
        model: $("model").value.trim(),
      };
    }
    SETTINGS.provider = next;
    $("baseUrl").value = "";
    fillAiFields(next, SETTINGS.providerConfigs[next] || {});
    await saveAiSettings();
    const list = await refreshModelChoices(next);
    status(
      $("connStatus"),
      "Provider: " + providerMeta(next).short + " · " + (list.length ? list.length + " model(s) available" : "model list unavailable — the curated default still works"),
      true
    );
  };

  $("apiKey").onchange = () => saveAiSettings();
  $("model").onchange = () => saveAiSettings();
  $("baseUrl").onchange = async () => { await saveAiSettings(); await refreshModelChoices(currentProvider()); };

  const list = await refreshModelChoices(SETTINGS.provider);
  const key = $("apiKey").value.trim();
  status(
    $("connStatus"),
    key
      ? "Key: saved ✓ · " + (list.length ? list.length + " model(s) available" : "using curated default") + " · changes save automatically."
      : "No key for " + providerMeta(SETTINGS.provider).short + " — paste one above (saved automatically).",
    !!key
  );
}

async function saveAiSettings() {
  const id = currentProvider();
  const cfg = {
    baseUrl: $("baseUrl").value.trim(),
    apiKey: $("apiKey").value.trim(),
    model: $("model").value.trim(),
  };
  SETTINGS.provider = id;
  SETTINGS.baseUrl = cfg.baseUrl;
  SETTINGS.apiKey = cfg.apiKey;
  SETTINGS.model = cfg.model;
  SETTINGS.providerConfigs = Object.assign({}, SETTINGS.providerConfigs);
  SETTINGS.providerConfigs[id] = cfg;
  const r = await chrome.runtime.sendMessage({
    type: "saveSettings",
    settings: {
      provider: id,
      baseUrl: cfg.baseUrl,
      apiKey: cfg.apiKey,
      model: cfg.model,
      providerConfigs: SETTINGS.providerConfigs,
    },
  }).catch(() => null);
  status($("connStatus"), r && r.ok ? "Saved ✓ " + providerMeta(id).short + " · " + (cfg.model || "no model") : "Could not save AI settings — reload the extension and retry.", !!(r && r.ok));
  return cfg;
}

function status(el, text, ok) {
  el.textContent = text;
  el.className = "status " + (ok === true ? "ok" : ok === false ? "err" : "");
}

/* ---------- 1b. Live model test — direct fetch, NOT via the service worker ---
 * Proves key/base/model/network in-page. If these are green but mapping still
 * fails, the problem is in the SW path; if red, it's the provider. */
$("testModels").onclick = async () => {
  const out = $("testResults"), btn = $("testModels");
  if (btn.disabled) return;
  btn.disabled = true;
  const lines = [];
  const render = () => (out.textContent = lines.join("\n"));
  const provider = currentProvider();
  const base = $("baseUrl").value.trim().replace(/\/+$/, "");
  const key = $("apiKey").value.trim();
  const live = await fetchLiveModels(provider).catch(() => []);
  const models = [...new Set([$("model").value.trim(), ...live, ...providerCurated(provider)])].filter(Boolean).slice(0, 6);
  lines.push(providerMeta(provider).label + ": " + base + (key ? " · key present ✓" : " · NO KEY ✗"));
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
      if (j && j.message && !ch) throw new Error(JSON.stringify(j.message).slice(0, 120)); // Inception validation shape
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
      // Repair one-line PDF text BEFORE dedupe: the same facts extracted from
      // four resume variants must collapse to the same normalized lines.
      const repaired = ex.ok && window.__OF && window.__OF.repairLayout
        ? window.__OF.repairLayout(ex.text || "")
        : (ex.text || "");
      got.push(ex.ok ? { name: f.name, cover, text: repaired.trim() } : { name: f.name, cover, err: ex.msg || "extraction unavailable" });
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
      provider: currentProvider(),
      baseUrl: $("baseUrl").value.trim(),
      apiKey: $("apiKey").value.trim(),
      model: $("model").value.trim() || undefined,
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
  //    override the model and retry on the provider's alternate models.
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

  // 0) Guaranteed local pass — the AI provider can be down entirely, so fill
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

  // Only BLANK AI-MAPPABLE fields are targets. Address, birthday, preferred
  // name, portfolio/website and work-authorization are deliberately excluded:
  // they are either too easy to misread or must never be inferred (EEO,
  // sponsorship, countries authorized to work). A fully populated profile
  // needs no AI call at all — that case used to report a false failure.
  const AI_KEYS = new Set([
    "firstName", "lastName", "fullName", "email", "phone", "phoneCode",
    "city", "state", "country", "linkedin", "github",
    "school", "degree", "major", "gradYear", "gradMonth", "gpa",
    "currentCompany", "currentTitle", "yearsExperience", "skills",
  ]);
  const NO_AI_KEYS = new Set(["gender", "ethnicity", "veteran", "disability", "sponsorship", "workCountries"]);
  const targets = keys.filter(([k]) => {
    if (!AI_KEYS.has(k) || NO_AI_KEYS.has(k)) return false;
    const el = $("pf_" + k);
    return el && !el.value.trim();
  });

  const mergedNote = "All duplicate lines across files were deleted; the merged master (" + master.length + " chars) is saved below.";
  const localNote = localFilled ? " · filled " + localFilled + " field(s) locally from resume facts" : "";
  const headNote =
    (fileCount ? "✓ " + fileCount + " file(s) merged, duplicates removed → " : "✓ ") +
    master.length + " chars master text" + localNote;

  // AI is only worth calling when an ESSENTIAL field is still blank. If the
  // deterministic parser already filled name/contact/location/education/current
  // role, the import is complete; asking AI about optional blanks caused false
  // "AI mapping failed" reports during provider hiccups. Typical resumes skip
  // the provider entirely.
  const ESSENTIAL_KEYS = new Set([
    "firstName", "lastName", "fullName", "email", "phone", "city", "country",
    "school", "degree", "major", "gradYear", "currentCompany", "currentTitle",
  ]);
  if (!targets.some(([k]) => ESSENTIAL_KEYS.has(k))) {
    st.textContent =
      headNote +
      (targets.length
        ? " · profile already complete (only " + targets.length + " optional field(s) blank) — no AI needed. Review and Save profile."
        : " · profile already complete — nothing left for AI. Review and Save profile.");
    return;
  }

  const provider = currentProvider();
  const savedModel = ($("model").value || "").trim();
  // The provider's curated, verified models come first; live ids fill the rest.
  // `alternatesFor` enforces the hard boundary: no Cline id ever reaches
  // Inception Labs and no Mercury id ever reaches the Cline gateway.
  let live = [];
  try {
    const lm = await chrome.runtime.sendMessage({
      type: "llmModels",
      provider,
      baseUrl: $("baseUrl").value.trim(),
      apiKey: $("apiKey").value.trim(),
    });
    if (lm && lm.ok) live = Array.isArray(lm.chat) ? lm.chat : (Array.isArray(lm.models) ? lm.models : []);
  } catch {}
  const alternates = PR ? PR.alternatesFor(provider, savedModel, live) : [];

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
      provider,
      baseUrl: $("baseUrl").value.trim(),
      apiKey: $("apiKey").value.trim(),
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
      // in 4–6s on every healthy provider model. One attempt per model.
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
      "Click Retry AI mapping to try the provider again.";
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
