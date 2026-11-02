/* OpenFill — job tracker: builds a job record from the page and detects application submits. */
(function () {
  "use strict";
  if (window.__OF && window.__OF.tracker) return;
  const u = window.__OF.util;

  const tracker = { buildRecord, detectSubmission, saveJob, listJobs, deleteJob, exportJobs };

  function guessCompany() {
    const og = document.querySelector('meta[property="og:site_name"], meta[name="company"], meta[property="og:title"]');
    const h = (og && og.content ? og.content : "").trim();
    if (h && h.length < 60) return h;
    const parts = location.hostname.split(".");
    const interesting = parts.filter((p) => !["www", "jobs", "careers", "job", "apply", "boards", "us", "com", "net", "org", "myworkdayjobs", "greenhouse", "lever", "ashbyhq", "smartrecruiters", "icims", "taleo"].includes(p));
    return interesting[0] ? interesting[0].toUpperCase() : location.hostname;
  }

  function guessJobTitle() {
    const t = document.title || "";
    const m = t.match(/^(?:(.*?)(?:\s*[-–|]|\s*at\s*|\s*Job\b))/i);
    if (m && m[1] && m[1].length < 80) return m[1].trim();
    const h1 = document.querySelector("h1,h2[data-testid*='title'],h1[data-testid]")?.textContent;
    return h1 ? h1.trim().slice(0, 100) : t.slice(0, 100);
  }

  function guessLocation() {
    const m = document.body.textContent.match(
      /(Remote( World(wide)?)?|Anywhere|[A-Z][a-z]+, [A-Z]{2}(?=,|\s|\b))/
    );
    return m ? m[0] : "";
  }

  function buildRecord() {
    const site = window.__OF.sites.detect();
    return {
      id: null,
      company: guessCompany(),
      title: guessJobTitle(),
      url: location.href.split("?")[0],
      provider: site ? site.label : null,
      location: guessLocation(),
      status: "saved",
      savedAt: new Date().toISOString(),
      updated: null,
    };
  }

  // Heuristics: explicit success words in the visible page, or URL changes like /confirm
  const SUCCESS_RE = /(thank you|application (?:has been )?(?:successfully )?(?:received|submitted)|your application is (?:complete|submitted)|success(?:fully submitted)?|we.{0,15}submitted)/i;

  function detectSubmission() {
    const text = document.body ? document.body.textContent || "" : "";
    if (text.length > 80000) text = text.slice(0, 80000);
    if (SUCCESS_RE.test(text)) {
      const url = location.href.toLowerCase();
      if (/\/confirm|submitted|success|thank/.test(url)) return true;
      // avoid false positives on pages that merely mention the phrase in a TBD FAQ
      const el = Array.from(document.querySelectorAll("h1,h2,h3,h4,p,div")).find((n) => n.children.length === 0 && SUCCESS_RE.test(n.textContent || ""));
      if (el && isVisibleEnough(el)) return true;
    }
    return false;
  }

  function isVisibleEnough(el) {
    const r = el.getBoundingClientRect();
    return r.width > 40 && r.height > 8 && r.y < window.innerHeight;
  }

  // ---- storage CRUD ------------------------------------------------------
  async function saveJob(record) {
    const { jobs = {} } = await u.get("jobs");
    const id = "j_" + Date.now() + "_" + Math.floor(Math.random() * 1000);
    record.id = id;
    jobs[id] = record;
    await u.set({ jobs });
    return id;
  }

  async function updateJob(id, patch) {
    const { jobs = {} } = await u.get("jobs");
    if (jobs[id]) Object.assign(jobs[id], patch, { updated: new Date().toISOString() });
    await u.set({ jobs });
  }

  async function listJobs() {
    const { jobs = {} } = await u.get("jobs");
    return Object.values(jobs).sort((a, b) => (b.savedAt || "").localeCompare(a.savedAt || ""));
  }

  async function deleteJob(id) {
    const { jobs = {} } = await u.get("jobs");
    delete jobs[id];
    await u.set({ jobs });
  }

  function exportJobs(records, format = "csv") {
    if (format === "json") return JSON.stringify(records, null, 2);
    const cols = ["company", "title", "url", "provider", "location", "status", "savedAt"];
    const esc = (v) => '"' + String(v == null ? "" : v).replace(/"/g, '""') + '"';
    return [cols.join(","), ...records.map((r) => cols.map((c) => esc(r[c])).join(","))].join("\n");
  }

  tracker.updateJob = updateJob;

  const w = window.__OF || (window.__OF = {});
  w.tracker = tracker;
})();
