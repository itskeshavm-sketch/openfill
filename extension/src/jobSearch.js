/* OpenFill — job search: free feeds + keyless web search, then AI ranking.
 *
 * Retrieval is deterministic: Remotive, RemoteOK and Keenable's keyless public
 * search return real listings. The model only ranks the supplied jobs, so it
 * can never invent a company or URL.
 *
 * Shared by:
 *   - the dashboard      (window.__OF.jobSearch)
 *   - the service worker (importScripts)
 *   - Node tests         (require)
 */
(function (global) {
  "use strict";

  const ENDPOINTS = {
    remotive: "https://remotive.com/api/remote-jobs",
    remoteok: "https://remoteok.com/api",
    keenable: "https://api.keenable.ai/v1/search/public",
  };

  // Keenable's public endpoint rejects keyless requests that target
  // linkedin.com, and site-scoped queries return blog/listing pages. One
  // general query plus the job-URL whitelist below is more reliable.
  const KEENABLE_TITLE = "OpenFill";

  const JOB_HOSTS = [
    /linkedin\.com\/jobs\/view\//i,
    /(?:jobs\.lever\.co|jobs\.eu\.lever\.co)\//i,
    /(?:job-boards|boards)\.greenhouse\.io\//i,
    /jobs\.ashbyhq\.com\//i,
    /remotive\.com\/remote\/jobs\//i,
    /(?:apply\.)?workable\.com\/(?:j|company)\//i,
    /recruitee\.com\/o\//i,
    /smartrecruiters\.com\//i,
    /indeed\.com\/(?:viewjob|jobs)\//i,
    /glassdoor\.com\/job-listing\//i,
    /ziprecruiter\.com\/(?:jobs|job)\//i,
    /wellfound\.com\/jobs\//i,
    /remoteok\.com\/remote-jobs\//i,
    /shine\.com\/jobs\//i,
    /naukri\.com\//i,
    /foundit\.com\//i,
    /timesjobs\.com\//i,
    /bayt\.com\/.*\/jobs\//i,
    /jooble\.org\/jdp\//i,
    /careerjet\./i,
    /instahyre\.com\/job/i,
    /cutshort\.io\/job/i,
    /workdayjobs\.com\//i,
    /myworkdayjobs\.com\//i,
    /taleo\.net\/careersection\//i,
    /icims\.com\/jobs\//i,
    /jobvite\.com\/careers\//i,
    /breezy\.hr\/p\//i,
    /teamtailor\.com\/jobs\//i,
    /personio\.com\/job\//i,
    /jobs\.smartrecruiters\.com\//i,
    /\/careers?\/[^/]*\/(?:jobs?|openings?|details)\//i,
  ];

  function s(v, max) {
    const out = String(v == null ? "" : v).replace(/\s+/g, " ").trim();
    return max && out.length > max ? out.slice(0, max).trim() : out;
  }

  function decodeEntities(v) {
    return String(v == null ? "" : v)
      .replace(/&nbsp;/gi, " ")
      .replace(/&amp;/gi, "&")
      .replace(/&lt;/gi, "<")
      .replace(/&gt;/gi, ">")
      .replace(/&quot;/gi, '"')
      .replace(/&#0*39;|&apos;/gi, "'")
      .replace(/&#x27;/gi, "'");
  }

  function stripHtml(v) {
    return decodeEntities(
      String(v == null ? "" : v)
        .replace(/<script[\s\S]*?<\/script>/gi, " ")
        .replace(/<style[\s\S]*?<\/style>/gi, " ")
        .replace(/<[^>]+>/g, " ")
    ).replace(/\s+/g, " ").trim();
  }

  function httpUrl(v) {
    const raw = s(v, 1200);
    if (!raw) return "";
    try {
      const u = new URL(raw);
      return /^https?:$/.test(u.protocol) ? u.toString() : "";
    } catch {
      return "";
    }
  }

  function urlKey(v) {
    const raw = httpUrl(v);
    if (!raw) return s(v).toLowerCase();
    try {
      const u = new URL(raw);
      const drop = ["utm_source", "utm_medium", "utm_campaign", "utm_term", "utm_content",
        "refid", "trackingid", "position", "pagenum", "ref", "source", "src"];
      for (const k of Array.from(u.searchParams.keys())) {
        if (drop.includes(k.toLowerCase())) u.searchParams.delete(k);
      }
      u.hash = "";
      return (u.hostname.replace(/^www\./i, "") + u.pathname + (u.search || "")).toLowerCase();
    } catch {
      return raw.toLowerCase();
    }
  }

  function hash(v) {
    let h = 2166136261;
    const str = String(v == null ? "" : v);
    for (let i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return (h >>> 0).toString(36);
  }

  function parseDate(v) {
    if (v == null || v === "") return "";
    let d;
    if (typeof v === "number") d = new Date(v < 1e12 ? v * 1000 : v);
    else d = new Date(String(v));
    return isNaN(d.getTime()) ? "" : d.toISOString();
  }

  function slugCompany(pathPart) {
    return s(String(pathPart || "").replace(/[-_]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase()), 120);
  }

  function companyFromUrl(v) {
    try {
      const u = new URL(v);
      const parts = u.pathname.split("/").filter(Boolean);
      if (/lever\.co$/i.test(u.hostname)) return slugCompany(parts[0]);
      if (/greenhouse\.io$/i.test(u.hostname)) return slugCompany(parts[0]);
      if (/ashbyhq\.com$/i.test(u.hostname)) return slugCompany(parts[0]);
      if (/workable\.com$/i.test(u.hostname)) return slugCompany(parts[1] || parts[0]);
      if (/recruitee\.com$/i.test(u.hostname)) return slugCompany(parts[0]);
      if (/smartrecruiters\.com$/i.test(u.hostname)) return slugCompany(parts[0]);
      return "";
    } catch {
      return "";
    }
  }

  function companyFromTitle(title) {
    const t = s(title, 240);
    // "Supply Chain Manager Job in Vision Unlimited at Chandigarh - Shine.com"
    const jobIn = /\bJob in\s+([^|·]+?)(?:\s+at\s+|\s+[-–—]\s+|\s*\||$)/i.exec(t);
    if (jobIn) return s(jobIn[1], 120);
    const m = /\bat\s+([^|·]+?)(?:\s+[-–—]\s+|\s*\||$)/i.exec(t);
    return m ? s(m[1], 120) : "";
  }

  function companyFromHost(v) {
    try {
      const host = new URL(v).hostname.replace(/^www\./i, "");
      if (/(?:linkedin|indeed|glassdoor|ziprecruiter|shine|naukri|foundit|timesjobs|bayt|jooble|careerjet|instahyre|cutshort|wellfound|remoteok|remotive)\./i.test(host)) return "";
      const first = host.split(".")[0];
      if (/^(?:jobs|careers|apply|job-boards|boards)$/i.test(first)) return "";
      return slugCompany(first);
    } catch {
      return "";
    }
  }

  function cleanTitle(title) {
    return s(title, 240)
      .replace(/\s*\|\s*(?:linkedin|indeed|glassdoor|ziprecruiter|reed|remotive|remoteok).*$/i, "")
      .replace(/\s+[-–—]\s+(?:jobs?|careers?|hiring)\s*$/i, "")
      .trim();
  }

  function isJobUrl(v) {
    const u = httpUrl(v);
    return !!u && JOB_HOSTS.some((re) => re.test(u));
  }

  function looksLikeListing(title) {
    return /\b(?:\d[\d,]*\+?\s+)?(?:open\s+)?(?:jobs|roles)\s+in\b|\bjob search\b|\bhiring now\b|\bopen roles\b/i.test(s(title));
  }

  function normalizeRemotive(raw) {
    if (!raw || typeof raw !== "object") return null;
    const url = httpUrl(raw.url);
    const title = s(raw.title, 240);
    if (!url || !title) return null;
    return {
      id: "remotive:" + (s(raw.id) || hash(url)),
      title,
      company: s(raw.company_name, 120),
      location: s(raw.candidate_required_location, 160),
      remote: true,
      url,
      description: stripHtml(raw.description).slice(0, 4000),
      postedAt: parseDate(raw.publication_date),
      salary: s(raw.salary, 120),
      tags: [s(raw.category, 80), s(raw.job_type, 80)].filter(Boolean),
      source: "Remotive",
      sourceId: "remotive",
    };
  }

  function normalizeRemoteOk(raw) {
    if (!raw || typeof raw !== "object") return null;
    const title = s(raw.position, 240);
    if (!title) return null;
    const url = httpUrl(raw.url) || (raw.slug ? "https://remoteok.com/remote-jobs/" + encodeURIComponent(raw.slug) : "");
    if (!url) return null;
    const salary = raw.salary_min || raw.salary_max
      ? "$" + (raw.salary_min ? Math.round(raw.salary_min / 1000) + "k" : "?") + "–$" + (raw.salary_max ? Math.round(raw.salary_max / 1000) + "k" : "?")
      : "";
    return {
      id: "remoteok:" + (s(raw.id) || hash(url)),
      title,
      company: s(raw.company, 120),
      location: s(raw.location, 160) || "Remote",
      remote: true,
      url,
      description: stripHtml(raw.description).slice(0, 4000),
      postedAt: parseDate(raw.date || raw.epoch),
      salary,
      tags: (Array.isArray(raw.tags) ? raw.tags : []).map((t) => s(t, 40)).filter(Boolean).slice(0, 12),
      source: "RemoteOK",
      sourceId: "remoteok",
    };
  }

  function normalizeKeenable(raw) {
    if (!raw || typeof raw !== "object") return null;
    const url = httpUrl(raw.url);
    const title = cleanTitle(raw.title);
    if (!url || !title || !isJobUrl(url) || looksLikeListing(title)) return null;
    const description = stripHtml(raw.snippet || raw.description || "").slice(0, 4000);
    const company = s(raw.company, 120) || companyFromTitle(title) || companyFromUrl(url) || companyFromHost(url);
    const remote = /\bremote|anywhere|worldwide|work from home\b/i.test(title + " " + description);
    return {
      id: "web:" + hash(urlKey(url)),
      title,
      company,
      location: s(raw.location, 160),
      remote: remote ? true : null,
      url,
      description,
      postedAt: parseDate(raw.published_at),
      salary: s(raw.salary, 120),
      tags: [],
      source: "Web",
      sourceId: "keenable",
    };
  }

  function dedupeJobs(jobs) {
    const out = [];
    const seen = new Map();
    for (const job of Array.isArray(jobs) ? jobs : []) {
      if (!job || !job.url || !job.title) continue;
      const key = urlKey(job.url);
      const prev = seen.get(key);
      if (!prev) {
        seen.set(key, job);
        out.push(job);
        continue;
      }
      // Prefer the structured feed row, but keep longer descriptions and any
      // fields it was missing (company/location/salary).
      const keep = prev.source === "Web" && job.source !== "Web" ? job : prev;
      const drop = keep === prev ? job : prev;
      keep.company = keep.company || drop.company;
      keep.location = keep.location || drop.location;
      keep.salary = keep.salary || drop.salary;
      keep.postedAt = keep.postedAt || drop.postedAt;
      if ((drop.description || "").length > (keep.description || "").length) keep.description = drop.description;
      const at = out.indexOf(prev);
      if (at !== -1) out[at] = keep;
      seen.set(key, keep);
    }
    return out;
  }

  const STOP_WORDS = new Set([
    "manager", "director", "senior", "junior", "lead", "head", "analyst",
    "specialist", "associate", "coordinator", "officer", "executive",
    "assistant", "intern",
  ]);

  function termsFrom(prefs) {
    const text = [prefs && prefs.titles, prefs && prefs.keywords].filter(Boolean).join(" , ");
    const parts = String(text).split(/[,;|/]+/).map((x) => s(x).toLowerCase()).filter((x) => x.length >= 2);
    const out = [];
    for (const part of parts) {
      if (out.indexOf(part) === -1) out.push(part);
      for (const word of part.split(/\s+/)) {
        if (word.length >= 3 && !STOP_WORDS.has(word) && out.indexOf(word) === -1) out.push(word);
      }
    }
    return out.slice(0, 20);
  }

  function haystack(job) {
    return [job.title, job.company, job.location, job.description, (job.tags || []).join(" ")].join(" ").toLowerCase();
  }

  function scoreJob(job, terms) {
    if (!terms.length) return 1;
    const title = String(job.title || "").toLowerCase();
    const tags = (job.tags || []).join(" ").toLowerCase();
    const body = haystack(job);
    let score = 0;
    for (const t of terms) {
      if (title.includes(t)) score += 6;
      else if (tags.includes(t)) score += 3;
      else if (body.includes(t)) score += 1;
    }
    return score;
  }

  function isRemoteJob(job) {
    return job.remote === true || /\bremote|anywhere|worldwide|work from home\b/i.test([job.title, job.location, job.description].join(" "));
  }

  const LOCATION_GROUPS = {
    india: ["india", "asia", "apac", "south asia"],
    us: ["us", "usa", "united states", "north america", "america"],
    uk: ["uk", "united kingdom", "britain", "england", "scotland", "wales"],
    eu: ["europe", "eu", "emea"],
    canada: ["canada"],
    australia: ["australia", "anz"],
  };

  function locationMismatch(job, where) {
    const loc = String((job && job.location) || "").toLowerCase();
    const w = String(where || "").toLowerCase();
    if (!loc || !w) return false;
    if (/\b(?:remote|anywhere|worldwide|global)\b/i.test(loc)) return false;
    const userGroup = Object.keys(LOCATION_GROUPS).find((k) => LOCATION_GROUPS[k].some((x) => w.includes(x)));
    if (!userGroup) return false;
    return Object.keys(LOCATION_GROUPS).some((k) => k !== userGroup
      && LOCATION_GROUPS[k].some((x) => new RegExp("\\b" + x + "\\b", "i").test(loc)));
  }

  function filterJobs(jobs, prefs) {
    const p = prefs || {};
    const terms = termsFrom(p);
    const now = Date.now();
    const maxAge = Math.max(1, Number(p.maxAgeDays) || 45) * 86400000;
    const where = s(p.location).toLowerCase();
    const out = [];
    for (const job of Array.isArray(jobs) ? jobs : []) {
      if (!job || !job.url || !job.title) continue;
      if (p.remoteOnly && !isRemoteJob(job)) continue;
      if (job.postedAt) {
        const t = Date.parse(job.postedAt);
        if (!isNaN(t) && now - t > maxAge) continue;
      }
      if (terms.length && scoreJob(job, terms) === 0) continue;
      if (where && locationMismatch(job, where)) continue;
      out.push(job);
    }
    out.sort((a, b) => scoreJob(b, terms) - scoreJob(a, terms)
      || String(b.postedAt || "").localeCompare(String(a.postedAt || "")));
    const limit = Math.max(1, Math.min(100, Number(p.limit) || 30));
    const cap = Math.max(1, Number(p.perSource) || 12);
    const perSource = {};
    const capped = [];
    for (const job of out) {
      const src = job.source || "Other";
      if ((perSource[src] || 0) >= cap) continue;
      perSource[src] = (perSource[src] || 0) + 1;
      capped.push(job);
    }
    return capped.slice(0, limit);
  }

  function rankCandidates(jobs, prefs) {
    const limit = Math.max(1, Math.min(30, Number(prefs && prefs.rankLimit) || 15));
    return (Array.isArray(jobs) ? jobs : []).slice(0, limit);
  }

  function scrubContact(v) {
    return s(v, 2500)
      .replace(/https?:\/\/\S+/gi, "[link]")
      .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[email]")
      .replace(/\b\d{7,}\b/g, "[phone]")
      .replace(/\b\d{3}[-.\s]\d{3}[-.\s]\d{4}\b/g, "[phone]")
      .replace(/\+\d[\d\s().-]{6,}\d/g, "[phone]")
      .replace(/\(\d{2,4}\)[\d\s.-]{5,}\d/g, "[phone]");
  }

  function profileSummary(profile) {
    const p = profile || {};
    const work = (Array.isArray(p.workHistory) ? p.workHistory : []).slice(0, 5).map((w) => ({
      company: s(w && w.company, 120),
      title: s(w && w.title, 120),
      from: s(w && w.from, 40),
      to: s(w && w.to, 40),
    })).filter((w) => w.company || w.title);
    const education = (Array.isArray(p.educationHistory) ? p.educationHistory : []).slice(0, 3).map((e) => ({
      school: s(e && e.school, 120),
      degree: s(e && e.degree, 80),
      major: s(e && e.major, 80),
      endYear: s(e && e.endYear, 10),
    })).filter((e) => e.school);
    return {
      currentTitle: s(p.title, 120) || (work[0] && work[0].title) || "",
      currentCompany: s(p.company, 120) || (work[0] && work[0].company) || "",
      location: [s(p.city, 80), s(p.country, 80)].filter(Boolean).join(", "),
      skills: s(p.skills, 600),
      yearsExperience: s(p.yearsExperience, 20),
      work,
      education,
      resume: scrubContact(p.resumeText),
    };
  }

  function buildRankMessages(profile, prefs, jobs) {
    const summary = profileSummary(profile);
    const p = prefs || {};
    const list = (Array.isArray(jobs) ? jobs : []).map((j) => ({
      id: j.id,
      title: j.title,
      company: j.company,
      location: j.location,
      source: j.source,
      postedAt: j.postedAt,
      salary: j.salary,
      description: s(j.description, 1200),
    }));
    const system = [
      "You rank job listings for one candidate inside a local-first job-application extension.",
      "Use ONLY the candidate profile and the supplied job listings. Never invent a job, company, URL, salary, or requirement.",
      "Score each job 0-100 for fit. 90+ means a strong title, seniority, skill and location match; 60-89 is worth applying; below 60 is a weak fit.",
      "Explain the score in one short sentence, list up to 3 missing qualifications, and suggest up to 5 keywords the candidate could add if they genuinely have them.",
      "Include every supplied job id exactly once. Do not rank anything that is not in the supplied list.",
      "Return ONLY valid JSON:",
      '{"matches":[{"id":"...","score":0,"why":"...","gaps":["..."],"keywords":["..."]}]}',
    ].join("\n");
    const user = [
      "CANDIDATE PROFILE (no contact details):",
      JSON.stringify(summary, null, 2),
      "",
      "JOB PREFERENCES:",
      JSON.stringify({
        titles: s(p.titles, 200),
        keywords: s(p.keywords, 300),
        location: s(p.location, 120),
        remoteOnly: !!p.remoteOnly,
      }, null, 2),
      "",
      "JOBS TO SCORE:",
      JSON.stringify(list, null, 2),
    ].join("\n");
    return [{ role: "system", content: system }, { role: "user", content: user }];
  }

  function parseJsonLoose(text) {
    const v = s(text);
    if (!v) return null;
    try { return JSON.parse(v); } catch {}
    const fenced = v.match(/```(?:json)?\s*([\s\S]*?)```/i);
    const body = fenced ? fenced[1] : v;
    const start = body.indexOf("{");
    const end = body.lastIndexOf("}");
    if (start >= 0 && end > start) {
      try { return JSON.parse(body.slice(start, end + 1)); } catch {}
    }
    const a = body.indexOf("[");
    const b = body.lastIndexOf("]");
    if (a >= 0 && b > a) {
      try { return JSON.parse(body.slice(a, b + 1)); } catch {}
    }
    return null;
  }

  function parseRankPayload(content, jobs) {
    const j = parseJsonLoose(content);
    const rows = Array.isArray(j) ? j : j && (Array.isArray(j.matches) ? j.matches : Array.isArray(j.jobs) ? j.jobs : []);
    if (!Array.isArray(rows)) return [];
    const byId = new Map();
    const byUrl = new Map();
    for (const job of Array.isArray(jobs) ? jobs : []) {
      byId.set(String(job.id), job);
      byUrl.set(urlKey(job.url), job);
    }
    const seen = new Set();
    const out = [];
    for (const row of rows) {
      if (!row || typeof row !== "object") continue;
      let job = byId.get(s(row.id)) || byUrl.get(urlKey(row.url));
      if (!job || seen.has(job.id)) continue;
      const score = Math.round(Number(row.score));
      if (!isFinite(score)) continue;
      seen.add(job.id);
      out.push({
        id: job.id,
        score: Math.max(0, Math.min(100, score)),
        why: s(row.why || row.reason, 300),
        gaps: (Array.isArray(row.gaps) ? row.gaps : []).map((g) => s(g, 160)).filter(Boolean).slice(0, 3),
        keywords: (Array.isArray(row.keywords) ? row.keywords : []).map((k) => s(k, 60)).filter(Boolean).slice(0, 5),
      });
    }
    out.sort((a, b) => b.score - a.score);
    return out;
  }

  function mergeRanks(jobs, ranks) {
    const byId = new Map((Array.isArray(ranks) ? ranks : []).map((r) => [r.id, r]));
    return (Array.isArray(jobs) ? jobs : []).map((j) => Object.assign({}, j, { match: byId.get(j.id) || null }))
      .sort((a, b) => ((b.match && b.match.score) || -1) - ((a.match && a.match.score) || -1)
        || String(b.postedAt || "").localeCompare(String(a.postedAt || "")));
  }

  function jobRecord(job) {
    return {
      id: "js_" + hash(job.url || job.id),
      company: s(job.company, 120),
      title: s(job.title, 200),
      url: httpUrl(job.url),
      provider: "Job search · " + s(job.source, 40),
      location: s(job.location, 160),
      status: "saved",
      savedAt: new Date().toISOString(),
      source: s(job.source, 40),
      score: job.match ? job.match.score : null,
    };
  }

  function defaultPrefs(profile) {
    const p = profile || {};
    const work = Array.isArray(p.workHistory) ? p.workHistory : [];
    const title = s(p.title, 120) || s(work[0] && work[0].title, 120);
    const skills = String(p.skills || "").split(/[,;|]/).map((x) => s(x)).filter(Boolean).slice(0, 5).join(", ");
    return {
      titles: title,
      keywords: skills,
      location: [s(p.city, 80), s(p.country, 80)].filter(Boolean).join(", "),
      remoteOnly: false,
      limit: 30,
      rankLimit: 15,
      maxAgeDays: 45,
    };
  }

  function searchQuery(prefs) {
    const p = prefs || {};
    return [s(p.titles, 160), s(p.keywords, 220), s(p.location, 100), p.remoteOnly ? "remote" : ""]
      .filter(Boolean).join(" ").trim();
  }

  function keenableQuery(prefs) {
    const p = prefs || {};
    const first = String(p.titles || "").split(/[,;|]/)[0].trim();
    const quoted = first && /\s/.test(first) ? '"' + first.replace(/"/g, "") + '"' : first;
    return [quoted, s(p.keywords, 220), s(p.location, 100), p.remoteOnly ? "remote" : ""]
      .filter(Boolean).join(" ").trim();
  }

  function endpointsFor(prefs) {
    const override = prefs && prefs.endpoints && typeof prefs.endpoints === "object" ? prefs.endpoints : {};
    return Object.assign({}, ENDPOINTS, override);
  }

  async function fetchJson(url, opts, fetchImpl) {
    const f = fetchImpl || (typeof fetch !== "undefined" ? fetch : null);
    if (!f) throw new Error("fetch is not available");
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15000);
    try {
      const res = await f(url, Object.assign({}, opts, { signal: controller.signal }));
      const text = await res.text();
      if (!res.ok) throw new Error("HTTP " + res.status + " " + text.slice(0, 120));
      try { return JSON.parse(text); } catch { throw new Error("Bad JSON from " + url); }
    } catch (e) {
      if (e && e.name === "AbortError") throw new Error("timed out");
      throw e;
    } finally {
      clearTimeout(timer);
    }
  }

  async function searchAll(prefs, fetchImpl) {
    const p = prefs || {};
    const ep = endpointsFor(p);
    const query = searchQuery(p);
    const firstTitle = String(p.titles || "").split(/[,;|]/)[0].trim();
    const results = [];
    const errors = [];
    const counts = { remotive: 0, remoteok: 0, keenable: 0 };

    const remotive = (async () => {
      const url = ep.remotive + (ep.remotive.includes("?") ? "&" : "?")
        + "limit=50" + (firstTitle ? "&search=" + encodeURIComponent(firstTitle) : "");
      const j = await fetchJson(url, { method: "GET" }, fetchImpl);
      const rows = (j && Array.isArray(j.jobs) ? j.jobs : []).map(normalizeRemotive).filter(Boolean);
      counts.remotive = rows.length;
      return rows;
    })();

    const remoteok = (async () => {
      const j = await fetchJson(ep.remoteok, { method: "GET" }, fetchImpl);
      const rows = (Array.isArray(j) ? j : []).map(normalizeRemoteOk).filter(Boolean);
      counts.remoteok = rows.length;
      return rows;
    })();

    const keenable = (async () => {
      const body = {
        query: keenableQuery(p) || "jobs",
        mode: "realtime",
        max_results: Math.max(1, Math.min(20, Number(p.webResults) || 10)),
      };
      if (p.maxAgeDays) body.published_after = Math.max(1, Number(p.maxAgeDays)) + "d";
      const j = await fetchJson(ep.keenable, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Keenable-Title": KEENABLE_TITLE },
        body: JSON.stringify(body),
      }, fetchImpl);
      const rows = (j && Array.isArray(j.results) ? j.results : []).map(normalizeKeenable).filter(Boolean);
      counts.keenable = rows.length;
      return rows;
    })();

    const settled = await Promise.allSettled([remotive, remoteok, keenable]);
    const names = ["Remotive", "RemoteOK", "Web"];
    settled.forEach((r, i) => {
      if (r.status === "fulfilled") results.push(...r.value);
      else errors.push({ source: names[i], message: String((r.reason && r.reason.message) || r.reason).slice(0, 160) });
    });

    const jobs = filterJobs(dedupeJobs(results), p);
    return { jobs, errors, counts, query };
  }

  const api = {
    ENDPOINTS,
    stripHtml,
    urlKey,
    parseDate,
    normalizeRemotive,
    normalizeRemoteOk,
    normalizeKeenable,
    dedupeJobs,
    scrubContact,
    termsFrom,
    scoreJob,
    filterJobs,
    locationMismatch,
    rankCandidates,
    profileSummary,
    buildRankMessages,
    parseRankPayload,
    mergeRanks,
    jobRecord,
    defaultPrefs,
    searchQuery,
    keenableQuery,
    searchAll,
  };

  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else {
    const w = global && global.__OF ? global.__OF : (global.__OF = {});
    w.jobSearch = api;
  }
})(typeof self !== "undefined" ? self : globalThis);
