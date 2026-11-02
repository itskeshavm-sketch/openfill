"use strict";

const $ = (id) => document.getElementById(id);

/* ---------- 1. Connection ---------- */
const FREE_CHOICES = [
  "nvidia/nemotron-3.5-super-vl:free",
  "openrouter/free",
  "liquid/lfm-2.5-2.6b:free",
  "cohere/north-mini-code:free",
];

async function loadSettings() {
  const { settings } = await chrome.storage.local.get("settings");
  const s = settings || {};
  $("baseUrl").value = s.baseUrl || "https://api.cline.bot/api/v1";
  $("apiKey").value = s.apiKey || "";
  $("allowNonFree").checked = !!s.allowNonFree;
  const modelSel = $("model");
  if (!s.model) {
    modelSel.value = FREE_CHOICES[0];
  } else if (!FREE_CHOICES.includes(s.model)) {
    modelSel.value = s.model;
  } else {
    modelSel.value = s.model;
  }
  const dl = $("freeList");
  dl.innerHTML = FREE_CHOICES.map((m) => `<option value="${m}"></option>`).join("");
}

function readConnection() {
  return {
    baseUrl: $("baseUrl").value.trim(),
    apiKey: $("apiKey").value.trim(),
    model: $("model").value.trim() || FREE_CHOICES[0],
    allowNonFree: $("allowNonFree").checked,
  };
}

$("save").onclick = async () => {
  const { settings } = await chrome.storage.local.get("settings");
  const s = Object.assign(settings || {}, readConnection());
  await chrome.storage.local.set({ settings: s });
  status($("connStatus"), "Saved.", true);
};

$("test").onclick = async () => {
  const st = $("connStatus");
  status(st, "Testing…");
  const { settings } = await chrome.storage.local.get("settings");
  const s = Object.assign(settings || {}, readConnection());
  await chrome.storage.local.set({ settings: s });
  const r = await chrome.runtime.sendMessage({ type: "llmPing" });
  if (r && r.ok) {
    status(st, "Connected ✓ — model replied: " + (r.reply || "(empty)"), true);
  } else {
    status(st, "Failed: " + ((r && r.error) || "no response"), false);
  }
};

$("fetchModels").onclick = async () => {
  const st = $("connStatus");
  status(st, "Fetching models…");
  const s0 = readConnection();
  const { settings } = await chrome.storage.local.get("settings");
  await chrome.storage.local.set({ settings: Object.assign(settings || {}, s0) });
  const r = await chrome.runtime.sendMessage({ type: "llmModels" });
  if (r && r.ok) {
    const list = r.allowNonFree ? r.models : r.free;
    $("freeList").innerHTML = (list.length ? list : FREE_CHOICES).map((m) => `<option value="${m}"></option>`).join("");
    status(st, `Got ${r.models.length} models (${r.free.length} free). Showing ${list.length}.`, true);
  } else {
    status(st, "Fetch failed: " + ((r && r.error) || "?"), false);
  }
};

function status(el, text, ok) {
  el.textContent = text;
  el.className = "status " + (ok === true ? "ok" : ok === false ? "err" : "");
}

/* ---------- 2. Profile ---------- */
const PROFILE_FIELDS_JSON = [
  ["firstName", "First Name"], ["lastName", "Last Name"], ["fullName", "Full Name"],
  ["preferredName", "Preferred Name"], ["email", "Email"], ["phone", "Phone"],
  ["birthday", "Birthday (MM/DD/YYYY)"],
  ["address1", "Address"], ["address2", "Address 2"], ["city", "City"],
  ["state", "State / Province"], ["zip", "Postal Code"], ["country", "Country"],
  ["linkedin", "LinkedIn URL"], ["github", "GitHub URL"], ["portfolio", "Portfolio"], ["website", "Website"],
  ["school", "School"], ["degree", "Highest Degree"], ["major", "Major"],
  ["gradYear", "Graduation Year"], ["gradMonth", "Graduation Month"], ["gpa", "GPA"],
  ["currentCompany", "Current Company"], ["currentTitle", "Current Role"],
  ["yearsExperience", "Years of Experience"], ["skills", "Skills (comma-separated)"],
  ["workAuth", "Authorized to work without sponsorship? (yes/no)"],
  ["sponsorship", "Needs sponsorship? (yes/no)"],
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
  const { settings } = await chrome.storage.local.get("settings");
  $("resumeText").value = (p.resumeText || "");
  $("allowNonFree").checked = !!((settings || {}).allowNonFree);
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
    const j = JSON.parse(await f.text());
    const p = j.profile || j;
    for (const [k] of PROFILE_FIELDS_JSON) if (p[k] !== undefined) $("pf_" + k).value = p[k];
    if (p.resumeText) $("resumeText").value = p.resumeText;
    $("saveProfile").click();
    status($("profileStatus"), "Imported.", true);
  } catch (err) {
    status($("profileStatus"), "Import failed: " + err.message, false);
  }
};

$("resumeFile").onchange = async (e) => {
  const f = e.target.files[0];
  if (!f) return;
  const buf = await f.arrayBuffer();
  let bin = "";
  const bytes = new Uint8Array(buf);
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  const r = await chrome.runtime.sendMessage({ type: "saveResumeFile", name: f.name, type: f.type, data: btoa(bin) });
  $("resumeState").textContent = r && r.ok ? "Attached: " + f.name : "Attachment failed.";
};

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
