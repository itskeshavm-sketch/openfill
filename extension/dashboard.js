"use strict";
const $ = (id) => document.getElementById(id);

let JOBS = [];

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

loadJobs();
