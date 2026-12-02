"use strict";

const $ = (id) => document.getElementById(id);

/* ---------- 1. AI provider + model -----------------------------------------
 * Three OpenAI-compatible providers are supported and their credentials are
 * stored SEPARATELY (settings.providerConfigs). Switching providers never
 * loses the other keys. Mercury 3 is the default; Cline's free models and
 * Groq's free tier remain selectable. Model ids must never cross providers. */
const PR = window.__OF && window.__OF.providers;
const PROVIDERS = (PR && PR.PROVIDERS) || {};
const DEFAULT_PROVIDER = (PR && PR.DEFAULT_PROVIDER) || "mercury";
const HIST = window.__OF && window.__OF.history;
const AS = window.__OF && window.__OF.assistant;
let SETTINGS = { provider: DEFAULT_PROVIDER, providerConfigs: {} };
let DIRTY = false;

const ASSISTANT_AVATAR =
  '<svg viewBox="0 0 128 128" aria-hidden="true" focusable="false">' +
    '<rect x="3" y="3" width="122" height="122" rx="30" fill="#101a30"/>' +
    '<rect x="3" y="3" width="122" height="122" rx="30" fill="none" stroke="#ffffff" stroke-opacity=".14" stroke-width="2"/>' +
    '<path d="M44 22H76L94 40V98C94 102.4 90.4 106 86 106H44C39.6 106 36 102.4 36 98V30C36 25.6 39.6 22 44 22Z" fill="#f4f7ff"/>' +
    '<path d="M76 22L94 40H82C78.7 40 76 37.3 76 34V22Z" fill="#35d0ba"/>' +
    '<rect x="48" y="50" width="32" height="5" rx="2.5" fill="#b7c6df"/>' +
    '<rect x="48" y="62" width="24" height="5" rx="2.5" fill="#c8d4e7"/>' +
    '<path d="M49 88L59 98L80 77" fill="none" stroke="#2bb8a2" stroke-width="7" stroke-linecap="round" stroke-linejoin="round"/>' +
  '</svg>';

function esc(v) {
  return String(v == null ? "" : v)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function toast(text, ok) {
  const el = $("toast");
  if (!el) return;
  el.textContent = text;
  el.className = "toast show " + (ok === false ? "err" : "ok");
  clearTimeout(toast._t);
  toast._t = setTimeout(() => { el.className = "toast"; }, 3200);
}

function setDirty(v) {
  DIRTY = !!v;
  const el = $("saveState");
  if (!el) return;
  el.classList.toggle("dirty", DIRTY);
  el.innerHTML = '<span class="save-dot"></span> ' + (DIRTY ? "Unsaved changes" : "Saved locally");
}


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

// The /models endpoint is cheap but providers rate-limit it like chat calls.
// Cache per provider+endpoint+key for a few minutes so toggling providers and
// clicking "Test AI models" do not burn the same per-minute quota.
const LIVE_MODELS = new Map();
const LIVE_MODELS_TTL = 5 * 60 * 1000;
async function fetchLiveModels(id, fresh = false) {
  const base = $("baseUrl").value.trim();
  const key = $("apiKey").value.trim();
  const cacheKey = id + "|" + base + "|" + key.slice(-6) + "|" + key.length;
  const hit = LIVE_MODELS.get(cacheKey);
  if (!fresh && hit && Date.now() - hit.at < LIVE_MODELS_TTL) return hit.list;
  const r = await chrome.runtime.sendMessage({
    type: "llmModels",
    provider: id,
    baseUrl: base,
    apiKey: key,
  }).catch(() => null);
  if (!r || !r.ok) return (hit && hit.list) || [];
  const chat = Array.isArray(r.chat) ? r.chat : (Array.isArray(r.models) ? r.models : []);
  const list = PR ? PR.liveModelsFor(id, chat) : chat;
  LIVE_MODELS.set(cacheKey, { at: Date.now(), list });
  return list;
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
      const body = JSON.stringify({
        model: m,
        messages: [{ role: "user", content: "Reply with exactly: PONG" }],
        temperature: 0,
        max_tokens: 256,
      });
      const callOnce = () => fetch(base + "/chat/completions", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: "Bearer " + key },
        body,
      });
      let r = await callOnce();
      if (r.status >= 500) {
        await new Promise((res) => setTimeout(res, 700));
        r = await callOnce();
      }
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
  ["phoneCode", "Phone Country Code"], ["birthday", "Date of Birth"],
  ["address1", "Address"], ["address2", "Address Line 2"], ["city", "City"],
  ["state", "State / Province"], ["zip", "Postal Code"], ["country", "Country"],
  ["linkedin", "LinkedIn URL"], ["github", "GitHub URL"], ["portfolio", "Portfolio"], ["website", "Website"],
  ["school", "School"], ["degree", "Highest Degree"], ["major", "Major"],
  ["gradYear", "Graduation Year"], ["gradMonth", "Graduation Month"], ["gpa", "GPA"],
  ["currentCompany", "Current Company"], ["currentTitle", "Current Role"],
  ["yearsExperience", "Years of Experience"], ["skills", "Skills"],
  ["expectedCtc", "Expected CTC"], ["currentCtc", "Current CTC"],
  ["workCountries", "Countries Authorized to Work In"],
  ["sponsorship", "Needs Sponsorship?"],
  ["gender", "Gender"], ["ethnicity", "Ethnicity"], ["veteran", "Veteran Status"], ["disability", "Disability Status"],
];

const PROFILE_LABELS = Object.fromEntries(PROFILE_FIELDS_JSON);
const PROFILE_HINTS = {
  phoneCode: "Auto-formats phone fields that need a country code, e.g. +91.",
  birthday: "MM/DD/YYYY — only used on date-of-birth fields.",
  expectedCtc: "Annual figure; used only on expected-compensation fields.",
  currentCtc: "Annual figure; used only on current-compensation fields.",
  address1: "Street address used by location fields.",
  skills: "Comma-separated, e.g. SQL, Python, supply chain planning.",
  workCountries: "Comma-separated, e.g. India, United States. Never inferred from a resume.",
  sponsorship: "Leave blank to answer per-country from the list above.",
  gender: "Only used when demographic fields are enabled. Never AI-inferred.",
  ethnicity: "Only used when demographic fields are enabled. Never AI-inferred.",
  veteran: "Only used when demographic fields are enabled. Defaults to No.",
  disability: "Only used when demographic fields are enabled. Defaults to No.",
};

const PROFILE_GROUPS = [
  { title: "Identity", note: "How applications reach you", fields: ["firstName", "lastName", "fullName", "preferredName", "email", "phone", "phoneCode", "birthday"] },
  { title: "Location", note: "Used by address and location questions", fields: ["address1", "address2", "city", "state", "zip", "country"] },
  { title: "Links", note: "Social and portfolio fields", fields: ["linkedin", "github", "portfolio", "website"] },
  { title: "Education summary", note: "Highest degree · history rows below stay authoritative", fields: ["school", "degree", "major", "gradYear", "gradMonth", "gpa"] },
  { title: "Current role & skills", note: "The first work-history row can fill these automatically", fields: ["currentCompany", "currentTitle", "yearsExperience", "skills", "expectedCtc", "currentCtc"] },
  { title: "Work authorization", note: "Only changed by you, never inferred", fields: ["workCountries", "sponsorship"] },
  { title: "Demographic (EEO)", note: "Never inferred · veteran/disability default to No", fields: ["gender", "ethnicity", "veteran", "disability"] },
];

const PROFILE_WIDE = new Set(["address1", "skills", "workCountries"]);
let CUSTOM_FIELDS = [];

function customFieldDefs(p) {
  const cfg = window.__OF && window.__OF.config;
  if (cfg && typeof cfg.customFieldsFor === "function") return cfg.customFieldsFor(p || {});
  return Array.isArray(p && p.customFields) ? p.customFields : [];
}

function renderProfileFields(p) {
  const grid = $("profileGrid");
  if (!grid) return;
  CUSTOM_FIELDS = customFieldDefs(p);
  const groups = PROFILE_GROUPS.map((group) => {
    const fields = group.fields.map((key) => {
      const label = PROFILE_LABELS[key] || key;
      const hint = PROFILE_HINTS[key] || "";
      const value = esc(p[key] || "");
      return `<div class="field${PROFILE_WIDE.has(key) ? " wide" : ""}">` +
        `<label for="pf_${key}">${esc(label)}</label>` +
        `<input id="pf_${key}" type="text" value="${value}" spellcheck="false" />` +
        (hint ? `<div class="hint">${esc(hint)}</div>` : "") +
        `</div>`;
    }).join("");
    return `<div class="field-group"><div class="field-group-head"><h3>${esc(group.title)}</h3><span>${esc(group.note)}</span></div><div class="grid">${fields}</div></div>`;
  });
  if (CUSTOM_FIELDS.length) {
    const fields = CUSTOM_FIELDS.map((f) => {
      const value = esc(p[f.key] || "");
      return `<div class="field wide">` +
        `<div class="custom-field-head"><label for="pf_${esc(f.key)}">${esc(f.label)}</label>` +
        `<button type="button" class="custom-remove" data-key="${esc(f.key)}">Remove</button></div>` +
        `<input id="pf_${esc(f.key)}" type="text" value="${value}" spellcheck="false" />` +
        `<div class="hint">Learned from an application form - reused when a site asks for this field.</div>` +
        `</div>`;
    }).join("");
    groups.push(
      `<div class="field-group"><div class="field-group-head"><h3>Additional fields</h3>` +
      `<span>Learned from application forms · editable and reusable</span></div>` +
      `<div class="grid">${fields}</div></div>`
    );
  }
  grid.innerHTML = groups.join("");
}

// Removing a learned field deletes its definition and value on the next save.
// Per-site corrections remain until "Forget this site's mappings" is used.
$("profileGrid").addEventListener("click", (e) => {
  const btn = e.target.closest(".custom-remove");
  if (!btn) return;
  const key = btn.dataset.key;
  CUSTOM_FIELDS = CUSTOM_FIELDS.filter((f) => f.key !== key);
  const next = collectProfileFromForm();
  renderProfileFields(next);
  setDirty(true);
});

/* ---------- 2a. Structured work + education history ---------------------- */
const HISTORY_DEFS = {
  work: {
    box: "workHistory",
    unit: "Company",
    fields: [
      ["company", "Company", "text"],
      ["title", "Role / title", "text"],
      ["start", "Start (e.g. Feb 2023)", "text"],
      ["end", "End (e.g. Present)", "text"],
      ["summary", "What you did / contributed (verbatim from the resume)", "textarea"],
    ],
  },
  education: {
    box: "educationHistory",
    unit: "Degree",
    fields: [
      ["school", "School / university", "text"],
      ["degree", "Degree (B.E., M.S., MBA…)", "text"],
      ["major", "Major / field", "text"],
      ["startYear", "Start year", "text"],
      ["endYear", "Graduation year", "text"],
      ["gpa", "GPA", "text"],
    ],
  },
};

function renumberHistory(kind) {
  const box = $(HISTORY_DEFS[kind].box);
  const unit = HISTORY_DEFS[kind].unit;
  Array.from(box.children).forEach((row, i) => {
    const n = row.querySelector(".hist-num");
    if (n) n.textContent = unit + " " + (i + 1);
  });
}

function addHistoryRow(kind, data = {}) {
  const def = HISTORY_DEFS[kind];
  const box = $(def.box);
  const row = document.createElement("div");
  row.className = "hist-row";
  row.dataset.kind = kind;

  const head = document.createElement("div");
  head.className = "hist-head";
  const num = document.createElement("span");
  num.className = "hist-num";
  const rm = document.createElement("button");
  rm.type = "button";
  rm.className = "alt hist-remove";
  rm.textContent = "Remove";
  head.append(num, rm);

  const grid = document.createElement("div");
  grid.className = "grid";
  for (const [field, label, type] of def.fields) {
    const cell = document.createElement("div");
    if (type === "textarea") cell.style.gridColumn = "1 / -1";
    const lab = document.createElement("label");
    lab.textContent = label;
    const input = type === "textarea" ? document.createElement("textarea") : document.createElement("input");
    if (type !== "textarea") input.type = "text";
    input.dataset.f = field;
    input.value = data[field] || "";
    cell.append(lab, input);
    grid.append(cell);
  }

  row.append(head, grid);
  box.append(row);
  renumberHistory(kind);
  return row;
}

function renderHistory(kind, list) {
  const box = $(HISTORY_DEFS[kind].box);
  box.innerHTML = "";
  const rows = (Array.isArray(list) ? list : []).filter((r) => r && Object.values(r).some((v) => String(v || "").trim()));
  // Two blank forms by default (and at least one spare row after an import
  // that found fewer) so the page always looks like a form, not an empty box.
  while (rows.length < 2) rows.push({});
  rows.forEach((r) => addHistoryRow(kind, r));
}

function readHistory(kind) {
  const box = $(HISTORY_DEFS[kind].box);
  return Array.from(box.querySelectorAll(".hist-row"))
    .map((row) => {
      const out = {};
      row.querySelectorAll("[data-f]").forEach((el) => { out[el.dataset.f] = el.value.trim(); });
      return out;
    })
    .filter((r) => Object.values(r).some((v) => v));
}

const EDU_RANK = [
  [/\bph\.?\s?d\b|doctorate|doctor of philosophy/i, 6],
  [/\bmba\b|master of business/i, 5],
  [/\bm\.?\s?tech\b|master of technology/i, 5],
  [/\bm\.?\s?s\.?\b|\bm\.?\s?sc\.?\b|master of science/i, 5],
  [/\bm\.?\s?e\.?\b|master of engineering/i, 5],
  [/\bm\.?\s?a\.?\b|master of arts/i, 5],
  [/\bpgdm\b|\bpgp\b|post.?graduate diploma/i, 5],
  [/\bb\.?\s?tech\b|bachelor of technology/i, 4],
  [/\bb\.?\s?e\.?\b|bachelor of engineering/i, 4],
  [/\bb\.?\s?s\.?\b|\bb\.?\s?sc\.?\b|bachelor of science/i, 4],
  [/\bb\.?\s?a\.?\b|bachelor of arts/i, 4],
  [/\bbba\b|bachelor of business/i, 4],
  [/\bmaster/i, 3],
  [/\bbachelor/i, 2],
];

function eduRank(s) {
  const v = String(s || "");
  for (const [re, rank] of EDU_RANK) if (re.test(v)) return rank;
  return 0;
}

function highestEducation(list) {
  return (Array.isArray(list) ? list : [])
    .filter((e) => e && (e.school || e.degree))
    .slice()
    .sort((a, b) => eduRank(b.degree) - eduRank(a.degree))[0] || null;
}

// Import/AI must not wipe rows the user already curated: fill only BLANK
// fields of a matching row, otherwise append a new row. Returns counts so the
// caller can report what happened.
function mergeHistory(kind, list) {
  const existing = readHistory(kind);
  const byKey = new Map();
  const byLoose = new Map();
  for (const r of existing) {
    byKey.set(HIST.historyKey(kind, r), r);
    const lk = HIST.historyLooseKey(kind, r);
    if (lk.replace(/\|/g, "").trim() && !byLoose.has(lk)) byLoose.set(lk, r);
  }
  const added = [];
  let filled = 0;
  for (const item of Array.isArray(list) ? list : []) {
    if (!item) continue;
    const key = HIST.historyKey(kind, item);
    const lk = HIST.historyLooseKey(kind, item);
    if (!key.replace(/\|/g, "").trim()) continue;
    const match = byKey.get(key) || (lk.replace(/\|/g, "").trim() ? byLoose.get(lk) : null);
    if (match) {
      for (const f of Object.keys(item)) {
        if (!String(match[f] || "").trim() && String(item[f] || "").trim()) {
          match[f] = String(item[f]).trim();
          filled++;
        }
      }
      continue;
    }
    if (byKey.has(key)) continue;
    byKey.set(key, item);
    if (lk.replace(/\|/g, "").trim()) byLoose.set(lk, item);
    added.push(item);
  }
  if (added.length || filled) renderHistory(kind, existing.concat(added));
  return { added: added.length, filled };
}

/* ---------- 2b. AI history extraction (grounded against the master text) -- */
async function aiExtractHistory(master) {
  const r = await chrome.runtime.sendMessage({
    type: "llmChat",
    provider: currentProvider(),
    baseUrl: $("baseUrl").value.trim(),
    apiKey: $("apiKey").value.trim(),
    model: $("model").value.trim() || undefined,
    messages: [
      {
        role: "system",
        content:
          "You extract employment and education history from a resume. Return ONLY JSON: " +
          '{"workHistory":[{"company":"","title":"","start":"","end":"","summary":""}],' +
          '"educationHistory":[{"school":"","degree":"","major":"","startYear":"","endYear":"","gpa":""}]}. ' +
          "Copy facts stated in the text; omit fields that are not stated. Never invent employers, titles, schools, degrees, dates, GPAs or achievements. " +
          'Use "Present" for a current role. summary = 1-3 sentences taken from that role\'s own bullets (max 400 chars). ' +
          "Newest first, at most 10 roles and 6 degrees.",
      },
      { role: "user", content: master.slice(0, 9000) },
    ],
    temperature: 0,
    maxTokens: 1600,
    timeoutMs: 60000,
  });
  if (!r || r.ok === false || !r.content) throw new Error((r && r.error) || "AI returned no text");
  const j = parseJsonLoose(r.content) || {};
  const ctx = HIST.contextFor(master);
  return {
    work: HIST.sanitize("work", ctx, j.workHistory, 10),
    education: HIST.sanitize("education", ctx, j.educationHistory, 6),
  };
}

async function loadProfile() {
  const { profile } = await chrome.storage.local.get("profile");
  const p = profile || {};
  renderProfileFields(p);
  renderHistory("work", p.workHistory);
  renderHistory("education", p.educationHistory);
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
  ASSISTANT_FILES = Object.values(rf).sort((a, b) => String(b.savedAt || "").localeCompare(String(a.savedAt || "")));
  await loadAssistant();
}

$("addWork").onclick = () => addHistoryRow("work", {});
$("addEducation").onclick = () => addHistoryRow("education", {});
for (const kind of Object.keys(HISTORY_DEFS)) {
  $(HISTORY_DEFS[kind].box).addEventListener("click", (e) => {
    const btn = e.target.closest(".hist-remove");
    if (!btn) return;
    const row = btn.closest(".hist-row");
    const box = $(HISTORY_DEFS[kind].box);
    row.remove();
    if (!box.children.length) addHistoryRow(kind, {});
    else renumberHistory(kind);
  });
}

$("aiHistory").onclick = async () => {
  const btn = $("aiHistory");
  if (btn.disabled) return;
  const master = $("resumeText").value.trim();
  if (master.length < 60) {
    status($("eduStatus"), "Import or paste a resume first — AI history needs the text to stay factual.", false);
    return;
  }
  const label = btn.textContent;
  btn.disabled = true;
  btn.textContent = "Reading the resume…";
  try {
    const got = await aiExtractHistory(master);
    const w = mergeHistory("work", got.work);
    const e = mergeHistory("education", got.education);
    const bits = [];
    if (w.added + e.added) bits.push((w.added + e.added) + " new row(s)");
    if (w.filled + e.filled) bits.push((w.filled + e.filled) + " blank field(s) completed");
    status(
      $("eduStatus"),
      bits.length
        ? "AI result: " + bits.join(" · ") + ". Review the rows, then Save profile."
        : "AI found no additional roles or degrees beyond what is already listed.",
      true
    );
  } catch (err) {
    status($("eduStatus"), "AI history failed: " + String((err && err.message) || err).slice(0, 140), false);
  } finally {
    btn.disabled = false;
    btn.textContent = label;
  }
};

/* Collect the whole page into the same profile shape the filler reads. Flat
 * current-company / education fields are derived from history only when they
 * are blank, so a manual override is never overwritten. */
function collectProfileFromForm() {
  const profile = {};
  for (const [k] of PROFILE_FIELDS_JSON) {
    const el = $("pf_" + k);
    profile[k] = el ? el.value.trim() : "";
  }
  profile.customFields = CUSTOM_FIELDS.map((f) => ({
    key: f.key,
    label: f.label,
    cat: f.cat || "custom",
    type: f.type || "text",
  }));
  for (const f of CUSTOM_FIELDS) {
    const el = $("pf_" + f.key);
    profile[f.key] = el ? el.value.trim() : "";
  }
  profile.resumeText = $("resumeText").value;
  profile.workHistory = readHistory("work");
  profile.educationHistory = readHistory("education");

  const w0 = profile.workHistory[0];
  if (w0) {
    if (!profile.currentCompany && w0.company) {
      profile.currentCompany = w0.company;
      if ($("pf_currentCompany")) $("pf_currentCompany").value = w0.company;
    }
    if (!profile.currentTitle && w0.title) {
      profile.currentTitle = w0.title;
      if ($("pf_currentTitle")) $("pf_currentTitle").value = w0.title;
    }
  }
  const edu = highestEducation(profile.educationHistory);
  if (edu) {
    for (const [flat, key] of [["school", "school"], ["degree", "degree"], ["major", "major"], ["gradYear", "endYear"], ["gpa", "gpa"]]) {
      if (!profile[flat] && edu[key]) {
        profile[flat] = edu[key];
        if ($("pf_" + flat)) $("pf_" + flat).value = edu[key];
      }
    }
  }
  return profile;
}

function collectAnswersFromForm() {
  const answers = {};
  for (const div of $("answersGrid").children) {
    const keyEl = div.querySelector(".a-key");
    const valEl = div.querySelector(".a-val");
    if (!keyEl || !valEl) continue;
    const k = keyEl.value.trim();
    if (k) answers[k] = valEl.value.trim();
  }
  return answers;
}

async function persistProfile(profile) {
  await chrome.storage.local.set({ profile });
  return profile;
}

async function saveProfileData(opts = {}) {
  const profile = collectProfileFromForm();
  const answers = collectAnswersFromForm();
  await chrome.storage.local.set({ profile, answers, fillCategories: readCats() });
  setDirty(false);
  updateAssistantHealth();
  updateAssistantContext();
  if (!opts.silent) {
    status($("profileStatus"), "Saved profile, answers and categories.", true);
    toast("Saved locally", true);
  }
  return { profile, answers };
}

$("saveProfile").onclick = () => saveProfileData();
if ($("topSave")) $("topSave").onclick = () => saveProfileData();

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
    if (Array.isArray(p.workHistory)) renderHistory("work", p.workHistory);
    if (Array.isArray(p.educationHistory)) renderHistory("education", p.educationHistory);
    const cfg = window.__OF && window.__OF.config;
    const incoming = cfg && cfg.customFieldsFor ? cfg.customFieldsFor(p) : [];
    if (incoming.length) {
      const merged = collectProfileFromForm();
      for (const key of Object.keys(p)) {
        if (key.startsWith("custom_")) merged[key] = p[key];
      }
      merged.customFields = incoming;
      renderProfileFields(merged);
    }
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
  updateAssistantContext();
  renderSuggestions();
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
  // Structured history: every role and every degree the text literally states.
  // Appended (never overwriting rows the user already edited).
  const localWork = mergeHistory("work", local.workHistory);
  const localEdu = mergeHistory("education", local.educationHistory);

  // If the local parser could not structure ANY role or degree (unusual layout,
  // scanned-ish text), ask the provider too. The grounding validator above
  // drops anything that is not literally present in the master text.
  let aiWork = { added: 0, filled: 0 };
  let aiEdu = { added: 0, filled: 0 };
  if (!(local.workHistory || []).length || !(local.educationHistory || []).length) {
    st.textContent = "Parsing the resume locally; asking AI for the history it could not structure…";
    try {
      const got = await aiExtractHistory(master);
      aiWork = mergeHistory("work", got.work);
      aiEdu = mergeHistory("education", got.education);
    } catch {}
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
  const histBits = [];
  const addedRows = localWork.added + localEdu.added + aiWork.added + aiEdu.added;
  const filledFields = localWork.filled + localEdu.filled + aiWork.filled + aiEdu.filled;
  if (addedRows) histBits.push(addedRows + " history row(s)");
  if (filledFields) histBits.push(filledFields + " history field(s) completed");
  const localNote = (localFilled ? " · filled " + localFilled + " field(s) locally from resume facts" : "") +
    (histBits.length ? " · " + histBits.join(" + ") + " added to history" : "");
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

// Export the merged resume text — the exact reference the AI reads for answers
// and the Assistant — as a plain .txt file the user can review or archive.
$("exportReference").onclick = () => {
  const text = ($("resumeText").value || "").trim() || window.__OF_MASTER || "";
  if (!text) {
    $("referenceStatus").textContent = "Nothing to export yet — add a resume file or paste text first.";
    return;
  }
  const blob = new Blob([text], { type: "text/plain;charset=utf-8" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = "openfill-ai-reference.txt";
  a.click();
  $("referenceStatus").textContent = "Downloaded the reference text the AI reads.";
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
  const entries = Object.entries(obj || {});
  if (!entries.length) {
    const empty = document.createElement("div");
    empty.className = "empty-state";
    empty.textContent = "No saved answers yet. Add one below — matching is case-insensitive and works inside longer questions.";
    grid.appendChild(empty);
    return;
  }
  for (const [k, v] of entries) grid.appendChild(answerRow(k, v));
}
function answerRow(k = "", v = "") {
  const div = document.createElement("div");
  div.className = "answer-row";
  div.innerHTML =
    `<div><label>Question phrase</label><input class="a-key" type="text" placeholder="e.g. why do you want to join" value="${esc(k)}" /></div>` +
    `<div><label>Saved answer</label><input class="a-val" type="text" placeholder="answer OpenFill should use" value="${esc(v)}" /></div>` +
    `<button class="btn ghost small a-del" type="button" title="Remove answer">Remove</button>`;
  div.querySelector(".a-del").onclick = () => div.remove();
  return div;
}
$("addAnswer").onclick = () => {
  const grid = $("answersGrid");
  const empty = grid.querySelector(".empty-state");
  if (empty) empty.remove();
  grid.appendChild(answerRow());
};

/* ---------- 5. Categories ---------- */
const CATS = [
  ["personal", "Personal", "Name, email, phone, birthday"],
  ["location", "Location", "Address and location questions"],
  ["links", "Social & Links", "LinkedIn, GitHub, portfolio, website"],
  ["education", "Education", "School, degree, major, graduation"],
  ["experience", "Experience", "Current role and work history"],
  ["workauth", "Work Authorization", "Countries authorized to work in"],
  ["eeo", "Demographic (EEO)", "Never AI-inferred · veteran/disability default to No"],
  ["custom", "Additional fields", "Learned from application forms, e.g. notice period"],
];
function renderCats(state) {
  $("catGrid").innerHTML = CATS.map(([id, label, desc]) =>
    `<div class="cat"><input type="checkbox" id="cat_${id}" ${state[id] !== false ? "checked" : ""} />` +
    `<div><label for="cat_${id}">${esc(label)}</label><span class="cat-desc">${esc(desc)}</span></div></div>`
  ).join("");
}
function readCats() {
  const out = {};
  for (const [id] of CATS) out[id] = $("cat_" + id).checked;
  return out;
}

/* ---------- 6. Assistant chat ------------------------------------------------
 * The assistant sees the same profile/history/answers/resume text the filler
 * uses. Its reply is parsed by src/assistant.js (strict key allow-list, EEO
 * rejected) and applied to the forms immediately, then auto-saved. Nothing is
 * sent until the user types; the welcome message is generated locally. */
const CHAT_STORE_KEY = "assistantChat";
const CHAT_MAX = 80;
let ASSISTANT_CHAT = [];
let ASSISTANT_BUSY = false;
let ASSISTANT_FILES = [];

const TAB_META = {
  assistant: ["Assistant", "Tell the assistant what to add, correct, or explain."],
  profile: ["Profile", "Your facts, work history, and education history."],
  resume: ["Resume & cover letters", "Upload once; text is extracted locally and merged."],
  ai: ["AI provider & model", "Bring your own OpenAI-compatible endpoint."],
  answers: ["Saved answers", "Reusable answers matched before AI is called."],
  categories: ["Fill categories", "Choose what OpenFill may fill on a form."],
};

function showTab(name, opts = {}) {
  const tab = TAB_META[name] ? name : "assistant";
  document.querySelectorAll(".nav-item[data-tab]").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.tab === tab);
  });
  document.querySelectorAll(".tab-panel").forEach((panel) => {
    const on = panel.dataset.panel === tab;
    panel.hidden = !on;
    panel.classList.toggle("active", on);
  });
  const meta = TAB_META[tab];
  if ($("pageTitle")) $("pageTitle").textContent = meta[0];
  if ($("pageSubtitle")) $("pageSubtitle").textContent = meta[1];
  if (opts.hash !== false && location.hash !== "#" + tab) {
    try { history.replaceState(null, "", "#" + tab); } catch {}
  }
  if (tab === "assistant") {
    updateAssistantHealth();
    updateAssistantContext();
    renderSuggestions();
    setTimeout(scrollChat, 30);
  }
}

function normText(v) {
  return String(v == null ? "" : v).toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

function chatTime(ts) {
  try {
    return new Date(ts || Date.now()).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  } catch { return ""; }
}

function renderChat() {
  const box = $("assistantMessages");
  if (!box) return;
  const list = ASSISTANT_CHAT.length
    ? ASSISTANT_CHAT
    : [{ role: "assistant", content: AS ? AS.greeting(collectProfileFromForm()) : "Hi — tell me what you'd like to add.", welcome: true, at: Date.now() }];
  box.innerHTML = list.map((m) => {
    const isUser = m.role === "user";
    const updates = Array.isArray(m.updates) ? m.updates : [];
    const questions = Array.isArray(m.questions) ? m.questions : [];
    return `<div class="msg ${isUser ? "user" : "assistant"}">` +
      `<div class="avatar ${isUser ? "user" : "brand"}">${isUser ? "YOU" : ASSISTANT_AVATAR}</div>` +
      `<div><div class="bubble">${esc(m.content)}</div>` +
      (updates.length ? `<div class="updates">${updates.map((u) => `<span class="chip">✓ ${esc(u)}</span>`).join("")}</div>` : "") +
      (questions.length ? `<div class="followups">${questions.map((q) => `<div class="followup">${esc(q)}</div>`).join("")}</div>` : "") +
      `<div class="meta">${esc(chatTime(m.at))}${m.error ? " · not sent" : ""}</div></div></div>`;
  }).join("");
  scrollChat();
}

function scrollChat() {
  const box = $("assistantMessages");
  if (box) box.scrollTop = box.scrollHeight;
}

function showTyping() {
  const box = $("assistantMessages");
  if (!box) return;
  const el = document.createElement("div");
  el.id = "assistantTyping";
  el.className = "msg assistant";
  el.innerHTML = `<div class="avatar brand">${ASSISTANT_AVATAR}</div><div class="bubble"><span class="typing"><span></span><span></span><span></span></span></div>`;
  box.appendChild(el);
  scrollChat();
}

function saveChat() {
  const data = {};
  data[CHAT_STORE_KEY] = ASSISTANT_CHAT.slice(-CHAT_MAX);
  return chrome.storage.local.set(data).catch(() => {});
}

function appendMessage(role, content, extra) {
  const msg = Object.assign({ role, content: String(content || ""), at: Date.now() }, extra || {});
  ASSISTANT_CHAT.push(msg);
  if (ASSISTANT_CHAT.length > CHAT_MAX) ASSISTANT_CHAT = ASSISTANT_CHAT.slice(-CHAT_MAX);
  saveChat();
  return msg;
}

async function loadAssistant() {
  const st = await chrome.storage.local.get(CHAT_STORE_KEY).catch(() => ({}));
  const raw = Array.isArray(st[CHAT_STORE_KEY]) ? st[CHAT_STORE_KEY] : [];
  ASSISTANT_CHAT = raw
    .filter((m) => m && (m.role === "user" || m.role === "assistant") && typeof m.content === "string")
    .slice(-CHAT_MAX)
    .map((m) => ({ role: m.role, content: m.content, at: m.at, updates: m.updates, questions: m.questions, error: m.error }));
  renderChat();
  updateAssistantHealth();
  updateAssistantContext();
  renderSuggestions();
}

function updateAssistantHealth() {
  if (!AS) return;
  const h = AS.profileHealth(collectProfileFromForm());
  const ring = $("assistantRing");
  if (ring) ring.style.background = `conic-gradient(var(--accent) ${h.percent * 3.6}deg, var(--border) 0deg)`;
  if ($("assistantScore")) $("assistantScore").textContent = h.percent + "%";
  if ($("assistantScoreLabel")) {
    $("assistantScoreLabel").textContent = h.percent >= 90 ? "Ready to fill" : h.percent >= 60 ? "Almost there" : h.percent >= 30 ? "Making progress" : "Getting started";
  }
  if ($("assistantScoreHint")) {
    $("assistantScoreHint").textContent = h.gaps.length ? h.gaps.length + " detail(s) would make autofill stronger." : "Core profile looks complete.";
  }
  const gaps = $("assistantGaps");
  if (!gaps) return;
  const top = h.gaps.slice(0, 4);
  gaps.innerHTML = top.length
    ? top.map((g) => `<div class="health-item"><span class="dot"></span><div><b>${esc(g.label)}</b><span>${esc(String(g.question).slice(0, 110))}</span></div></div>`).join("")
    : `<div class="empty-state">No core gaps — tell me about a new role, degree or correction.</div>`;
}

function updateAssistantContext() {
  const profile = collectProfileFromForm();
  const work = profile.workHistory.length;
  const edu = profile.educationHistory.length;
  const answers = Object.keys(collectAnswersFromForm()).length;
  const chars = ($("resumeText").value || "").trim().length;
  const files = ASSISTANT_FILES.length;
  const health = AS ? AS.profileHealth(profile) : { filled: 0, total: 0 };
  if ($("assistantContext")) {
    $("assistantContext").textContent = work + " role(s) · " + edu + " degree(s) · " + (chars ? chars.toLocaleString() + " resume chars" : "no resume text yet");
  }
  const sources = $("assistantSources");
  if (sources) {
    sources.innerHTML = [
      ["Profile", health.filled + "/" + health.total + " core fields"],
      ["Work history", work + " row(s)"],
      ["Education", edu + " row(s)"],
      ["Saved answers", answers + " answer(s)"],
      ["Resume text", chars ? chars.toLocaleString() + " chars" : "not added"],
      ["Uploaded files", files + " stored"],
    ].map(([label, value]) => `<div class="source-row"><span>${esc(label)}</span><b>${esc(value)}</b></div>`).join("");
  }
}

function starterFor(gap) {
  switch (gap && gap.key) {
    case "birthday": return "My date of birth is ";
    case "phone": return "My phone number is ";
    case "email": return "My email is ";
    case "address": return "My address is ";
    case "workCountries": return "I'm authorized to work in ";
    case "education": return "I studied ";
    case "currentRole": return "I work as ";
    case "workHistory": return "I have a role: ";
    case "educationHistory": return "I also studied ";
    case "skills": return "My skills include ";
    case "linkedin": return "My LinkedIn is ";
    case "yearsExperience": return "I have years of experience: ";
    default: return "";
  }
}

function renderSuggestions() {
  const box = $("assistantSuggestions");
  if (!box) return;
  if (ASSISTANT_CHAT.length) { box.innerHTML = ""; return; }
  const items = [{ label: "What's missing?", send: "What's missing in my profile?" }];
  if (AS) {
    for (const gap of AS.missingProfileItems(collectProfileFromForm(), { limit: 3 })) {
      items.push({ label: "Add " + gap.label.toLowerCase(), fill: starterFor(gap) });
    }
  }
  items.push({ label: "Add a role", fill: "I have a new role: " });
  items.push({ label: "Add a degree", fill: "I studied " });
  box.innerHTML = items.map((item, i) => `<button class="suggestion" type="button" data-i="${i}">${esc(item.label)}</button>`).join("");
  box.querySelectorAll(".suggestion").forEach((btn) => {
    btn.onclick = () => {
      const item = items[Number(btn.dataset.i)];
      if (!item) return;
      if (item.send) { sendChat(item.send); return; }
      const input = $("assistantInput");
      if (!input) return;
      input.value = item.fill || "";
      input.focus();
      autoGrow(input);
    };
  });
}

function autoGrow(el) {
  if (!el) return;
  el.style.height = "auto";
  el.style.height = Math.min(el.scrollHeight, 140) + "px";
}

function setAssistantBusy(busy, text) {
  ASSISTANT_BUSY = !!busy;
  const send = $("assistantSend");
  if (send) send.disabled = !!busy;
  if ($("assistantStatus")) $("assistantStatus").textContent = text || (busy ? "Thinking…" : "Ready");
}

/* Update rows returned by the assistant. Matching is by company/school (or
 * title/degree), then by a single non-empty row for date-only corrections. A
 * blank spare row is reused before appending so the form does not grow junk. */
function applyHistoryPatch(kind, list) {
  if (!Array.isArray(list) || !list.length) return 0;
  const def = HISTORY_DEFS[kind];
  const box = $(def.box);
  if (!box) return 0;
  const rows = () => Array.from(box.querySelectorAll(".hist-row"));
  const fieldNames = def.fields.map((f) => f[0]);
  let touched = 0;
  for (const patch of list) {
    if (!patch || typeof patch !== "object") continue;
    const clean = {};
    for (const f of fieldNames) {
      const v = String(patch[f] == null ? "" : patch[f]).trim();
      if (v) clean[f] = v;
    }
    if (!Object.keys(clean).length) continue;
    const ident = kind === "work" ? (clean.company || clean.title) : (clean.school || clean.degree);
    const identNorm = normText(ident);
    let target = null;
    if (identNorm) {
      const keys = kind === "work" ? ["company", "title"] : ["school", "degree"];
      target = rows().find((row) => keys.some((f) => {
        const el = row.querySelector(`[data-f="${f}"]`);
        const v = normText(el && el.value);
        return v && (v === identNorm || v.includes(identNorm) || identNorm.includes(v));
      })) || null;
    }
    if (!target) {
      const blank = rows().find((row) => fieldNames.every((f) => {
        const el = row.querySelector(`[data-f="${f}"]`);
        return !String((el && el.value) || "").trim();
      }));
      if (blank && identNorm) target = blank;
    }
    if (!target && !identNorm) {
      const filled = rows().filter((row) => fieldNames.some((f) => {
        const el = row.querySelector(`[data-f="${f}"]`);
        return String((el && el.value) || "").trim();
      }));
      if (filled.length === 1) target = filled[0];
    }
    if (target) {
      for (const [f, v] of Object.entries(clean)) {
        const el = target.querySelector(`[data-f="${f}"]`);
        if (el && el.value.trim() !== v) { el.value = v; touched++; }
      }
    } else {
      addHistoryRow(kind, clean);
      touched++;
    }
  }
  if (touched) renumberHistory(kind);
  return touched;
}

async function applyAssistantPayload(payload) {
  const chips = [];
  let changed = false;
  for (const [key, rawValue] of Object.entries(payload.profile || {})) {
    const value = String(rawValue == null ? "" : rawValue).trim();
    const el = $("pf_" + key);
    if (!el || !value || el.value.trim() === value) continue;
    el.value = value;
    changed = true;
    chips.push((AS && AS.PROFILE_LABELS[key]) || PROFILE_LABELS[key] || key);
  }
  const work = applyHistoryPatch("work", payload.workHistory);
  if (work) { chips.push("Work history"); changed = true; }
  const edu = applyHistoryPatch("education", payload.educationHistory);
  if (edu) { chips.push("Education history"); changed = true; }

  const incomingCustom = Array.isArray(payload.customFields) ? payload.customFields : [];
  if (incomingCustom.length) {
    const merged = collectProfileFromForm();
    const defs = CUSTOM_FIELDS.slice();
    let customTouched = false;
    for (const f of incomingCustom) {
      if (!f || !f.key || !f.label || !String(f.value || "").trim()) continue;
      let itemTouched = false;
      const labelNorm = String(f.label).toLowerCase().replace(/\s+/g, " ").trim();
      let def = defs.find((d) => d.key === f.key) ||
        defs.find((d) => String(d.label || "").toLowerCase().replace(/\s+/g, " ").trim() === labelNorm);
      if (!def) {
        def = { key: f.key, label: f.label, cat: "custom", type: "text" };
        defs.push(def);
        itemTouched = true;
      } else if (def.label !== f.label) {
        def.label = f.label;
        itemTouched = true;
      }
      const value = String(f.value).trim();
      if (String(merged[f.key] == null ? "" : merged[f.key]) !== value) {
        merged[f.key] = value;
        itemTouched = true;
      }
      if (itemTouched) {
        customTouched = true;
        chips.push(f.label);
      }
    }
    if (customTouched) {
      merged.customFields = defs;
      renderProfileFields(merged);
      changed = true;
    }
  }

  let answersChanged = false;
  const answers = collectAnswersFromForm();
  for (const [key, rawValue] of Object.entries(payload.answers || {})) {
    const value = String(rawValue == null ? "" : rawValue).trim();
    if (!key || !value) continue;
    const existing = Object.keys(answers).find((k) => AS && AS.normKey(k) === AS.normKey(key));
    if (existing) {
      if (answers[existing] !== value) { answers[existing] = value; answersChanged = true; }
    } else {
      answers[key] = value;
      answersChanged = true;
    }
  }
  if (answersChanged) {
    renderAnswers(answers);
    chips.push("Saved answer");
    changed = true;
  }
  if (changed) await saveProfileData({ silent: true });
  updateAssistantHealth();
  updateAssistantContext();
  return { chips: Array.from(new Set(chips)), changed };
}

async function sendChat(textArg) {
  if (ASSISTANT_BUSY) return;
  const input = $("assistantInput");
  const text = String(textArg != null ? textArg : (input && input.value) || "").trim();
  if (!text) return;
  appendMessage("user", text);
  if (input) { input.value = ""; autoGrow(input); }
  renderChat();
  showTyping();
  setAssistantBusy(true, "Thinking…");
  const prior = ASSISTANT_CHAT.slice(0, -1);
  try {
    const profile = collectProfileFromForm();
    const answers = collectAnswersFromForm();
    const messages = AS.buildMessages({
      profile,
      answers,
      resumeText: $("resumeText").value || "",
      resumeFiles: ASSISTANT_FILES,
      chat: prior,
      userText: text,
    });
    const r = await chrome.runtime.sendMessage({
      type: "llmChat",
      provider: currentProvider(),
      baseUrl: $("baseUrl").value.trim(),
      apiKey: $("apiKey").value.trim(),
      model: $("model").value.trim() || undefined,
      messages,
      temperature: 0.4,
      maxTokens: 2048,
      timeoutMs: 60000,
    });
    if (!r || r.ok === false || !r.content) {
      throw new Error((r && r.error) || "The provider returned no text.");
    }
    const payload = AS.parseAssistantPayload(r.content, { userText: text, profile });
    const applied = await applyAssistantPayload(payload);
    appendMessage("assistant", payload.reply, { updates: applied.chips, questions: payload.questions });
    setAssistantBusy(false, applied.changed ? "Updated & saved" : "Ready");
  } catch (err) {
    const msg = String((err && err.message) || err).slice(0, 220);
    const lead = /empty response|ran out of tokens/i.test(msg)
      ? "The AI model returned an empty reply. "
      : "I couldn't reach the AI provider just now. ";
    appendMessage("assistant", lead + msg + " Your profile is unchanged — try again, or check AI & models.", { error: true });
    setAssistantBusy(false, "Provider error");
  } finally {
    const typing = $("assistantTyping");
    if (typing) typing.remove();
    renderChat();
    renderSuggestions();
    updateAssistantHealth();
    updateAssistantContext();
    if (input) input.focus();
  }
}

if ($("assistantSend")) $("assistantSend").onclick = () => sendChat();
if ($("assistantInput")) {
  $("assistantInput").addEventListener("input", (e) => autoGrow(e.target));
  $("assistantInput").addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      sendChat();
    }
  });
}
if ($("assistantClear")) {
  $("assistantClear").onclick = async () => {
    if (ASSISTANT_BUSY) return;
    ASSISTANT_CHAT = [];
    await chrome.storage.local.remove(CHAT_STORE_KEY).catch(() => {});
    renderChat();
    renderSuggestions();
    updateAssistantHealth();
    updateAssistantContext();
    if ($("assistantStatus")) $("assistantStatus").textContent = "Chat cleared";
    if ($("assistantInput")) $("assistantInput").focus();
  };
}

document.querySelectorAll(".nav-item[data-tab]").forEach((btn) => {
  btn.addEventListener("click", () => showTab(btn.dataset.tab));
});
window.addEventListener("hashchange", () => showTab((location.hash || "#assistant").slice(1), { hash: false }));

for (const id of ["profileGrid", "workHistory", "educationHistory", "resumeText", "answersGrid", "catGrid"]) {
  const el = $(id);
  if (!el) continue;
  el.addEventListener("input", () => setDirty(true));
  el.addEventListener("change", () => setDirty(true));
}
showTab((location.hash || "#assistant").slice(1), { hash: false });

async function loadAll() {
  await loadSettings();
  await loadProfile();
  updateAssistantHealth();
  updateAssistantContext();
}

loadAll();
