"use strict";

const $ = (id) => document.getElementById(id);

/* ---------- 1. Model selector (key is pre-wired in src/secrets.js) ---------- */
const FREE_CHOICES = [
  "nvidia/nemotron-3.5-super-vl:free",
  "openrouter/free",
  "liquid/lfm-2.5-2.6b:free",
  "cohere/north-mini-code:free",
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

$("resumeFile").onchange = async (e) => {
  const f = e.target.files[0];
  if (!f) return;
  const st = $("resumeState");
  const buf = await f.arrayBuffer();
  const bytes = new Uint8Array(buf);

  // 1) store the file itself — used to auto-attach on application file inputs
  try {
    let bin = "";
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
    chrome.runtime.sendMessage({ type: "saveResumeFile", name: f.name, type: f.type, data: btoa(bin) }, () => void chrome.runtime.lastError); // attach state is reported below after extraction
  } catch {}

  // 2) extract resume text in-page (docx zip/deflate, legacy .doc scan, txt)
  const zl = window.__OF && window.__OF.ziplite;
  if (!zl) { st.textContent = "Extractor not loaded — resume file stored, text paste required."; return; }
  const ex = zl.extract(f.name, bytes);
  if (!ex.ok) { st.textContent = "File stored for attaching. " + (ex.msg || "Text extraction unavailable."); return; }
  const text = (ex.text || "").trim();
  if (text.length < 40) { st.textContent = "Extracted too little text (" + text.length + " chars) — paste resume text manually."; return; }
  $("resumeText").value = text;
  st.textContent = "Extracted via " + ex.how + " · " + text.length + " chars — asking AI where the values go…";

  // 3) THE AI DECIDES WHERE EXTRACTED DATA LANDS — suggests updates for the
  //    empty/conflicting profile inputs. Nothing writes to storage here: you
  //    review the changed inputs and click "Save profile" yourself.
  const keys = PROFILE_FIELDS_JSON.filter(([k]) => k !== "resumeText");
  const current = {};
  for (const [k] of keys) { const v = $("pf_" + k).value.trim(); if (v) current[k] = v; }
  try {
    // Free reasoning models sometimes burn the whole output budget on hidden
    // reasoning and return nothing (gateway error: "empty response content").
    // Retry ladder: tighter resume input, larger output allowance.
    const attempts = [
      { maxTokens: 1500, chars: 3500 },
      { maxTokens: 2400, chars: 2400 },
    ];
    let content = null, lastErr = "";
    for (const a of attempts) {
      const resp = await chrome.runtime.sendMessage({
        type: "llmChat",
        messages: [
          {
            role: "system",
            content:
              "You place resume facts into job-application profile fields. Return ONLY compact JSON, no prose: {\"updates\":[{\"key\":\"<field key>\",\"value\":\"<short plain string>\"}]}. " +
              "Field keys and meanings: " + keys.map(([k, label]) => k + " = " + label).join("; ") + ". " +
              "Rules: use ONLY facts stated in the resume; omit keys the resume does not clearly support; " +
              "keep an existing value unless the resume contradicts it; split names correctly (first/middle/last); " +
              "never invent employers, degrees, dates, numbers or certifications. At most 12 updates; each value under 120 chars.",
          },
          {
            role: "user",
            content:
              "Current profile values (JSON): " + JSON.stringify(current) +
              "\n\nRESUME TEXT:\n" + text.slice(0, a.chars),
          },
        ],
        temperature: 0,
        maxTokens: a.maxTokens,
      });
      if (resp && resp.ok && resp.content) { content = resp.content; break; }
      lastErr = (resp && resp.error) || "no response from model";
      if (!/empty response|no response/i.test(lastErr)) break;
    }
    if (!content) throw new Error(lastErr);
    const j = parseJsonLoose(content);
    const updates = (j && j.updates) || [];
    let applied = 0;
    const allowed = new Set(keys.map(([k]) => k));
    for (const u of updates) {
      if (!u || !allowed.has(u.key) || u.value == null) continue;
      const el = $("pf_" + u.key);
      if (!el) continue;
      const val = String(u.value).slice(0, 600).trim();
      if (!val) continue;
      const before = el.value;
      el.value = val;
      applied++;
    }
    st.textContent = applied
      ? "AI extracted " + text.length + " chars and filled " + applied + " field(s) from the resume — review the changed inputs, then click Save profile."
      : "Text extracted (" + text.length + " chars). AI suggested no field changes — review and Save profile.";
  } catch (err) {
    st.textContent = "Text extracted (" + text.length + " chars). AI mapping failed: " + (err && err.message ? err.message : String(err)).slice(0, 140);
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
