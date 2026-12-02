"use strict";
const $ = (id) => document.getElementById(id);
const JS = window.__OF && window.__OF.jobSearch;

let JOBS = [];
let TRACKED_URLS = new Set();
let JOB_RESULTS = [];
let JOB_PREFS = null;
let JOB_ID_MAP = new Map();
let LAST_SEARCH_ERRORS = [];

function fmtDate(iso) {
  try {
    return new Date(iso).toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
  } catch {
    return iso || "";
  }
}

async function loadJobs() {
  const got = await chrome.storage.local.get("jobs");
  JOBS = Object.values(got.jobs || {}).sort((a, b) => (b.savedAt || "").localeCompare(a.savedAt || ""));
  TRACKED_URLS = new Set(JOBS.map((j) => (JS ? JS.urlKey(j.url) : j.url)).filter(Boolean));
  render();
}

function render() {
  const f = $("filter").value;
  const rows = JOBS.filter((j) => (f === "all" ? true : j.status === f));
  const tb = $("rows");
  tb.innerHTML = "";
  if (!rows.length) {
    $("empty").style.display = "block";
    return;
  }
  $("empty").style.display = "none";
  for (const j of rows) {
    const tr = document.createElement("tr");
    tr.innerHTML =
      `<td>${esc(j.company || "—")}</td>` +
      `<td><a href="${esc(j.url || "#")}" target="_blank">${esc(j.title || "(untitled)")}</a><div class="mono">${esc(j.url || "")}</div></td>` +
      `<td>${esc(j.location || "—")}</td>` +
      `<td>${j.provider ? esc(j.provider) : "—"}</td>` +
      `<td>${fmtDate(j.savedAt)} <span class="badge ${j.status === "applied" ? "b-applied" : "b-saved"}">${esc(j.status)}</span></td>` +
      `<td><span class="del" data-id="${esc(j.id)}">Delete</span></td>`;
    tb.appendChild(tr);
  }
}

function esc(s) {
  return String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

$("filter").onchange = render;
$("refresh").onclick = loadJobs;

$("rows").onclick = async (e) => {
  const id = e.target.getAttribute("data-id");
  if (!id) return;
  const got = await chrome.storage.local.get("jobs");
  const jobs = got.jobs || {};
  delete jobs[id];
  await chrome.storage.local.set({ jobs });
  loadJobs();
};

function exportData(kind) {
  const cols = ["company", "title", "url", "provider", "location", "status", "savedAt"];
  let content, mime, ext;
  if (kind === "json") {
    content = JSON.stringify(JOBS, null, 2);
    mime = "application/json";
    ext = "json";
  } else {
    const q = (v) => '"' + String(v == null ? "" : v).replace(/"/g, '""') + '"';
    content = [cols.join(","), ...JOBS.map((j) => cols.map((c) => q(j[c])).join(","))].join("\n");
    mime = "text/csv";
    ext = "csv";
  }
  const blob = new Blob([content], { type: mime });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = "openfill-applications." + ext;
  a.click();
}

$("exportCsv").onclick = () => exportData("csv");
$("exportJson").onclick = () => exportData("json");

/* ---------------------------- find jobs ---------------------------------- */

function fmtDay(iso) {
  try {
    return new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
  } catch {
    return "";
  }
}

function setJobStatus(text) {
  const el = $("jobStatus");
  if (el) el.textContent = text || "";
}

function switchTab(name) {
  document.querySelectorAll(".tab").forEach((t) => t.classList.toggle("on", t.getAttribute("data-tab") === name));
  $("tab-apps").hidden = name !== "apps";
  $("tab-find").hidden = name !== "find";
}

function jobScoreClass(score) {
  return score >= 80 ? "high" : score < 60 ? "low" : "";
}

async function loadJobPrefs() {
  if (!JS) {
    setJobStatus("Job search module missing — reload the extension (chrome://extensions ↻).");
    return;
  }
  const got = await chrome.storage.local.get(["jobSearchPrefs", "profile"]);
  let prefs = got.jobSearchPrefs;
  if (!prefs || typeof prefs !== "object" || !prefs.titles) prefs = JS.defaultPrefs(got.profile || {});
  JOB_PREFS = prefs;
  $("jobTitles").value = prefs.titles || "";
  $("jobLocation").value = prefs.location || "";
  $("jobKeywords").value = prefs.keywords || "";
  $("jobRemote").checked = !!prefs.remoteOnly;
  $("jobLimit").value = String(prefs.limit || 30);
}

function readJobPrefs() {
  const base = JOB_PREFS || {};
  return Object.assign({}, base, {
    titles: $("jobTitles").value.trim(),
    location: $("jobLocation").value.trim(),
    keywords: $("jobKeywords").value.trim(),
    remoteOnly: $("jobRemote").checked,
    limit: Number($("jobLimit").value) || 30,
    rankLimit: base.rankLimit || 15,
    maxAgeDays: base.maxAgeDays || 45,
  });
}

function saveJobPrefs() {
  const prefs = readJobPrefs();
  JOB_PREFS = prefs;
  chrome.storage.local.set({ jobSearchPrefs: prefs }).catch(() => {});
}

function renderJobResults() {
  const box = $("jobResults");
  if (!box) return;
  box.innerHTML = "";
  JOB_ID_MAP = new Map(JOB_RESULTS.map((j) => [j.id, j]));
  if (!JOB_RESULTS.length) {
    const p = document.createElement("div");
    p.className = "empty";
    p.textContent = LAST_SEARCH_ERRORS.length
      ? "No jobs returned. " + LAST_SEARCH_ERRORS.map((e) => e.source + ": " + e.message).join(" · ")
      : "No matching jobs yet. Add a target title and press Search jobs.";
    box.appendChild(p);
    return;
  }
  const frag = document.createDocumentFragment();
  for (const j of JOB_RESULTS) {
    const match = j.match;
    const score = match ? `<div class="score ${jobScoreClass(match.score)}">${match.score}</div>` : "";
    const meta = [j.company, j.location, j.source, j.postedAt ? fmtDay(j.postedAt) : ""]
      .filter(Boolean).map(esc).join(" · ");
    const desc = j.description
      ? `<p class="job-desc">${esc(j.description.slice(0, 280))}${j.description.length > 280 ? "…" : ""}</p>`
      : "";
    const why = match && match.why ? `<div class="job-why"><b>Why:</b> ${esc(match.why)}</div>` : "";
    const gaps = match && match.gaps && match.gaps.length
      ? `<div class="job-gaps"><b>Gaps:</b> ${esc(match.gaps.join(" · "))}</div>` : "";
    const tracked = TRACKED_URLS.has(JS.urlKey(j.url));
    const card = document.createElement("article");
    card.className = "job-card";
    card.innerHTML =
      `<div class="job-top"><div><h3><a href="${esc(j.url)}" target="_blank" rel="noopener">${esc(j.title)}</a></h3>` +
      `<div class="job-meta">${meta || "—"}</div></div>${score}</div>` +
      desc + why + gaps +
      `<div class="job-actions"><a class="btn-link" href="${esc(j.url)}" target="_blank" rel="noopener">Open</a>` +
      `<button class="track" type="button" data-id="${esc(j.id)}"${tracked ? " disabled" : ""}>${tracked ? "Tracked ✓" : "Track"}</button>` +
      (j.salary ? `<span class="muted">${esc(j.salary)}</span>` : "") +
      `</div>`;
    frag.appendChild(card);
  }
  box.appendChild(frag);
}

async function findJobs() {
  if (!JS) {
    setJobStatus("Job search module missing — reload the extension.");
    return;
  }
  const prefs = readJobPrefs();
  if (!prefs.titles) {
    setJobStatus("Add a target job title first.");
    $("jobTitles").focus();
    return;
  }
  JOB_PREFS = prefs;
  saveJobPrefs();
  const btn = $("findJobs");
  btn.disabled = true;
  btn.textContent = "Searching…";
  $("rankJobs").disabled = true;
  setJobStatus("Searching Remotive, RemoteOK and Keenable…");
  try {
    const r = await chrome.runtime.sendMessage({ type: "jobsSearch", prefs });
    if (!r || r.ok === false) throw new Error((r && r.error) || "Job search failed.");
    JOB_RESULTS = JS.mergeRanks(Array.isArray(r.jobs) ? r.jobs : [], []);
    LAST_SEARCH_ERRORS = Array.isArray(r.errors) ? r.errors : [];
    renderJobResults();
    const bits = [`${JOB_RESULTS.length} job${JOB_RESULTS.length === 1 ? "" : "s"}`];
    if (r.query) bits.push("query: " + r.query);
    if (LAST_SEARCH_ERRORS.length) bits.push(`${LAST_SEARCH_ERRORS.length} source(s) failed`);
    setJobStatus(bits.join(" · "));
    $("rankJobs").disabled = !JOB_RESULTS.length;
  } catch (e) {
    JOB_RESULTS = [];
    LAST_SEARCH_ERRORS = [];
    renderJobResults();
    setJobStatus("Search failed: " + String((e && e.message) || e).slice(0, 220));
  } finally {
    btn.disabled = false;
    btn.textContent = "Search jobs";
  }
}

async function rankJobs() {
  if (!JS || !JOB_RESULTS.length) return;
  const prefs = JOB_PREFS || readJobPrefs();
  const jobs = JS.rankCandidates(JOB_RESULTS, prefs);
  const profile = (await chrome.storage.local.get("profile")).profile || {};
  const messages = JS.buildRankMessages(profile, prefs, jobs);
  const btn = $("rankJobs");
  btn.disabled = true;
  btn.textContent = "Ranking…";
  setJobStatus(`Scoring ${jobs.length} job(s) with your AI provider…`);
  try {
    const r = await chrome.runtime.sendMessage({
      type: "llmChat",
      messages,
      temperature: 0.2,
      maxTokens: 2048,
      timeoutMs: 60000,
    });
    if (!r || r.ok === false || !r.content) throw new Error((r && r.error) || "The provider returned no text.");
    const ranks = JS.parseRankPayload(r.content, jobs);
    if (!ranks.length) throw new Error("The model returned no usable scores.");
    JOB_RESULTS = JS.mergeRanks(JOB_RESULTS, ranks);
    renderJobResults();
    setJobStatus(`Ranked ${ranks.length} job(s). The model only scored the supplied listings.`);
  } catch (e) {
    setJobStatus("Ranking failed: " + String((e && e.message) || e).slice(0, 240));
  } finally {
    $("rankJobs").disabled = false;
    $("rankJobs").textContent = "Rank with AI";
  }
}

async function trackJob(id) {
  if (!JS) return;
  const job = JOB_ID_MAP.get(id) || JOB_RESULTS.find((j) => j.id === id);
  if (!job) return;
  const got = await chrome.storage.local.get("jobs");
  const jobs = got.jobs || {};
  const key = JS.urlKey(job.url);
  const existing = Object.values(jobs).find((j) => JS.urlKey(j.url) === key);
  if (existing) {
    TRACKED_URLS.add(key);
    renderJobResults();
    setJobStatus("Already in Applications.");
    return;
  }
  const rec = JS.jobRecord(job);
  jobs[rec.id] = rec;
  await chrome.storage.local.set({ jobs });
  TRACKED_URLS.add(key);
  await loadJobs();
  renderJobResults();
  setJobStatus("Saved to Applications.");
}

document.querySelectorAll(".tab").forEach((t) => {
  t.onclick = () => switchTab(t.getAttribute("data-tab"));
});

if ($("findJobs")) $("findJobs").onclick = findJobs;
if ($("rankJobs")) $("rankJobs").onclick = rankJobs;
if ($("jobResults")) {
  $("jobResults").onclick = (e) => {
    const btn = e.target.closest ? e.target.closest(".track") : null;
    if (btn) trackJob(btn.getAttribute("data-id"));
  };
}
["jobTitles", "jobLocation", "jobKeywords", "jobRemote", "jobLimit"].forEach((id) => {
  const el = $(id);
  if (el) el.addEventListener("change", saveJobPrefs);
});

loadJobs();
loadJobPrefs();
