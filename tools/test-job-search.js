/* Job search tests: free-feed normalization, dedupe, filtering, ranking and
 * the strict score parser. No network. Run: node tools/test-job-search.js */
const js = require("../extension/src/jobSearch.js");

const checks = [];
const check = (name, ok, got) => checks.push([name, ok, got]);

const remotive = {
  id: 101,
  url: "https://remotive.com/remote/jobs/supply-chain/supply-chain-manager-101?utm_source=newsletter",
  title: "Supply Chain Manager",
  company_name: "Northwind Logistics",
  candidate_required_location: "India",
  description: "<p>Own procurement and <b>planning</b> across factories.</p>",
  publication_date: "2026-11-20T10:00:00Z",
  salary: "$80k–$100k",
  category: "Supply Chain",
  job_type: "full_time",
};

const remoteok = {
  id: 202,
  slug: "operations-analyst",
  company: "Acme",
  position: "Operations Analyst",
  location: "Remote",
  description: "<div>ERP, forecasting and Excel.</div>",
  date: "2026-11-25T00:00:00Z",
  salary_min: 70000,
  salary_max: 90000,
  tags: ["operations", "excel"],
  url: "https://remoteok.com/remote-jobs/operations-analyst-acme-202",
};

const linkedin = {
  title: "Supply Chain Manager - Aerospace at PPG - Mojave, CA | LinkedIn Jobs",
  url: "https://linkedin.com/jobs/view/supply-chain-manager-aerospace-at-ppg-4488087778?position=1&trackingId=abc",
  snippet: "Lead procurement and planning. Remote optional.",
  published_at: "2026-11-28T00:00:00Z",
};

const listing = {
  title: "11,000+ Supply Chain Jobs in United States | LinkedIn",
  url: "https://linkedin.com/jobs/search?keywords=supply%20chain",
  snippet: "Browse jobs.",
};

const lever = {
  title: "Supply Chain Manager at Acme",
  url: "https://jobs.lever.co/acme/abc-123",
  snippet: "Own planning and procurement.",
};

const r = js.normalizeRemotive(remotive);
check("Remotive title", r.title === "Supply Chain Manager", r);
check("Remotive company", r.company === "Northwind Logistics", r);
check("Remotive location", r.location === "India", r);
check("Remotive strips HTML", r.description === "Own procurement and planning across factories.", r.description);
check("Remotive salary", r.salary === "$80k–$100k", r.salary);
check("Remotive posted date", r.postedAt === "2026-11-20T10:00:00.000Z", r.postedAt);
check("Remotive is remote", r.remote === true, r.remote);

const o = js.normalizeRemoteOk(remoteok);
check("RemoteOK title", o.title === "Operations Analyst", o);
check("RemoteOK company", o.company === "Acme", o);
check("RemoteOK salary", o.salary === "$70k–$90k", o.salary);
check("RemoteOK tags", o.tags.join(",") === "operations,excel", o.tags);
check("RemoteOK is remote", o.remote === true, o.remote);

const li = js.normalizeKeenable(linkedin);
check("Keenable LinkedIn accepted", !!li, li);
check("Keenable cleans the LinkedIn suffix", li && li.title === "Supply Chain Manager - Aerospace at PPG - Mojave, CA", li && li.title);
check("Keenable extracts company", li && li.company === "PPG", li && li.company);
check("Keenable tracks the source", li && li.source === "Web", li && li.source);
check("Keenable listing page rejected", js.normalizeKeenable(listing) === null, js.normalizeKeenable(listing));
check("Keenable non-job URL rejected", js.normalizeKeenable({ title: "A post", url: "https://example.com/blog" }) === null);

const lv = js.normalizeKeenable(lever);
check("Keenable Lever company from URL", lv && lv.company === "Acme", lv && lv.company);

const dup = js.normalizeRemotive(Object.assign({}, remotive, { url: remotive.url.replace("?utm_source=newsletter", "") }));
const deduped = js.dedupeJobs([dup, li, lv, js.normalizeKeenable(linkedin)]);
check("dedupe collapses tracking variants", deduped.length === 3 && deduped.filter((j) => /linkedin/.test(j.url)).length === 1, deduped.map((j) => j.url));
check("dedupe keeps the structured feed row", deduped.find((j) => /remotive/.test(j.url)).source === "Remotive", deduped);

const prefs = { titles: "Supply Chain Manager", keywords: "procurement", location: "India", remoteOnly: false, limit: 30, maxAgeDays: 365 };
const software = {
  id: "x", title: "Senior Software Engineer", company: "Acme", location: "India", remote: true,
  url: "https://example.com/jobs/1", description: "React and TypeScript", postedAt: "2026-11-30T00:00:00Z", source: "Remotive",
};
const filtered = js.filterJobs([r, o, software, li], prefs);
check("filter drops an unrelated title", !filtered.some((j) => /Software/.test(j.title)), filtered.map((j) => j.title));
check("filter keeps matching jobs", filtered.some((j) => /Supply Chain/.test(j.title)), filtered.map((j) => j.title));

const remoteOnly = js.filterJobs([
  Object.assign({}, r, { remote: false, location: "Mumbai" }),
  o,
], { titles: "Operations", remoteOnly: true, maxAgeDays: 365 });
check("remote-only drops an on-site row", remoteOnly.length === 1 && remoteOnly[0].source === "RemoteOK", remoteOnly.map((j) => j.source));

const old = Object.assign({}, r, { postedAt: "2020-01-01T00:00:00Z" });
check("max age drops stale postings", js.filterJobs([old], { titles: "Supply Chain", maxAgeDays: 45 }).length === 0);

check("location filter drops a US-only job for India", js.locationMismatch({ location: "US Only" }, "India") === true);
check("location filter keeps a remote job", js.locationMismatch({ location: "Remote" }, "India") === false);
check("location filter keeps the matching country", js.locationMismatch({ location: "India" }, "India") === false);
check("location filter drops Europe for India", js.locationMismatch({ location: "Europe" }, "India") === true);

check("terms include the phrase and its words", (() => {
  const t = js.termsFrom({ titles: "Supply Chain Manager", keywords: "ERP" });
  return t.includes("supply chain manager") && t.includes("supply") && t.includes("erp");
})());

const profile = {
  firstName: "Alex", lastName: "Example", email: "alex@example.com", phone: "5550100",
  title: "Supply Chain Manager", company: "Northwind", city: "Pune", country: "India",
  skills: "procurement, planning, ERP", yearsExperience: "8",
  resumeText: "Alex Example. alex@example.com. 5550100. Built planning models.",
  workHistory: [{ company: "Northwind", title: "Supply Chain Manager", from: "2021", to: "Present" }],
  educationHistory: [{ school: "Example College", degree: "B.A.", major: "History", endYear: "2019" }],
};
const summary = js.profileSummary(profile);
check("profile summary keeps the target title", summary.currentTitle === "Supply Chain Manager", summary);
check("profile summary omits email", !JSON.stringify(summary).includes("alex@example.com"), summary);
check("profile summary omits phone", !JSON.stringify(summary).includes("5550100"), summary);

const messages = js.buildRankMessages(profile, prefs, [r, o]);
check("rank prompt has a system message", messages[0].role === "system" && /Never invent/i.test(messages[0].content));
check("rank prompt carries the job id", messages[1].content.includes(r.id), messages[1].content.slice(0, 120));
check("rank prompt carries no email", !messages[1].content.includes("alex@example.com"));
check("rank prompt carries no phone", !messages[1].content.includes("5550100"));

const ranks = js.parseRankPayload(JSON.stringify({
  matches: [
    { id: r.id, score: 91, why: "Strong title match.", gaps: ["No aerospace"], keywords: ["SAP"] },
    { id: o.id, score: 140, why: "Clamped." },
    { url: o.url, score: 72, why: "Duplicate URL, should be dropped." },
    { id: "invented", score: 99, why: "Should be dropped." },
    { url: "https://evil.example/job", score: 100, why: "Should be dropped." },
    { id: r.id, score: 10, why: "Duplicate id." },
  ],
}), [r, o]);
check("rank parser keeps only supplied jobs", ranks.length === 2, ranks);
check("rank parser clamps scores", ranks.find((x) => x.id === o.id).score === 100, ranks);
check("rank parser sorts best first", ranks[0].id === o.id && ranks[0].score === 100 && ranks[1].id === r.id, ranks);

const merged = js.mergeRanks([o, r], ranks);
check("merge puts scored jobs first", merged[0].id === o.id && merged[0].match.score === 100 && merged[1].id === r.id, merged.map((j) => [j.id, j.match && j.match.score]));
check("merge leaves unscored jobs alone", merged.every((j) => "match" in j), merged);

const record = js.jobRecord(Object.assign({}, r, { match: { score: 88 } }));
check("tracker record has a job-search id", /^js_/.test(record.id), record.id);
check("tracker record is saved", record.status === "saved" && record.provider === "Job search · Remotive", record);
check("tracker record keeps the score", record.score === 88, record.score);

function resp(obj, ok) {
  return {
    ok: ok !== false,
    status: ok === false ? 500 : 200,
    text: async () => JSON.stringify(obj),
  };
}

(async () => {
  const seen = { keenable: 0, titles: [], query: "" };
  const mockFetch = async (url, opts) => {
    if (/remotive/.test(url)) {
      return resp({ jobs: [remotive, { id: 9, url: "https://remotive.com/remote/jobs/eng/9", title: "Software Engineer", company_name: "Acme", candidate_required_location: "India", description: "React", publication_date: "2026-11-30T00:00:00Z" }] });
    }
    if (/remoteok/.test(url)) return resp([{ legal: "attribution" }, remoteok]);
    if (/keenable/.test(url)) {
      seen.keenable++;
      seen.titles.push(opts.headers["X-Keenable-Title"]);
      const body = JSON.parse(opts.body);
      seen.query = body.query;
      return resp({ mode: "realtime", results: [linkedin, lever, listing] });
    }
    throw new Error("unexpected URL " + url);
  };
  const out = await js.searchAll(Object.assign({}, prefs, {
    maxAgeDays: 365,
    endpoints: { remotive: "http://local/remotive", remoteok: "http://local/remoteok", keenable: "http://local/keenable" },
  }), mockFetch);
  check("searchAll merges all three sources", out.jobs.length >= 3, out.jobs.map((j) => j.source));
  check("searchAll counts structured feeds", out.counts.remotive === 2 && out.counts.remoteok === 1, out.counts);
  check("searchAll calls Keenable once", seen.keenable === 1, seen.keenable);
  check("searchAll sends a quoted role query", /"Supply Chain Manager"/.test(seen.query), seen.query);
  check("searchAll identifies the app to Keenable", seen.titles.every((t) => t === "OpenFill"), seen.titles);
  check("searchAll drops the listing page", !out.jobs.some((j) => /jobs\/search/.test(j.url)), out.jobs.map((j) => j.url));
  check("searchAll has no source errors", out.errors.length === 0, out.errors);

  const partial = await js.searchAll(Object.assign({}, prefs, {
    titles: "Operations",
    endpoints: { remotive: "http://local/remotive-bad", remoteok: "http://local/remoteok", keenable: "http://local/keenable" },
  }), async (url) => {
    if (/remotive-bad/.test(url)) return resp({ error: "down" }, false);
    if (/remoteok/.test(url)) return resp([remoteok]);
    return resp({ results: [] });
  });
  check("searchAll tolerates one failed source", partial.jobs.length === 1 && partial.errors.length === 1, partial);

  let fail = 0;
  for (const [name, ok, got] of checks) {
    if (!ok) fail++;
    console.log((ok ? "PASS" : "FAIL") + "  " + name + (ok ? "" : "  (got: " + JSON.stringify(got) + ")"));
  }
  console.log(fail ? "\n" + fail + " FAILED" : "\nALL JOB SEARCH CHECKS PASSED (" + checks.length + ")");
  process.exit(fail ? 1 : 0);
})();
