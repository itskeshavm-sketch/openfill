/* End-to-end check for the dashboard "Find jobs" tab.
 *
 * A local fake server stands in for Remotive, RemoteOK, Keenable and the AI
 * provider, so this runs offline and deterministic. It verifies:
 *   - the tab exists and loads profile-derived preferences
 *   - free feeds merge, dedupe and drop unrelated/listing results
 *   - Keenable receives the app title and a quoted role query
 *   - AI ranking only scores supplied jobs and never sees email/phone
 *   - a ranked job can be tracked into Applications
 *
 * Run: node tools/e2e-jobs.js
 */
const fs = require("fs");
const path = require("path");
const os = require("os");
const http = require("http");
const { spawn } = require("child_process");

const root = path.join(__dirname, "..");
const ext = path.join(root, "extension");
const profileDir = path.join(os.tmpdir(), "of-jobs-e2e-" + Date.now());
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function findChromium() {
  const base = path.join(os.homedir(), "AppData/Local/ms-playwright");
  if (fs.existsSync(base)) {
    const dirs = fs.readdirSync(base).filter((d) => /^chromium-\d+$/.test(d)).sort().reverse();
    for (const d of dirs) {
      for (const sub of ["chrome-win64", "chrome-win"]) {
        const p = path.join(base, d, sub, "chrome.exe");
        if (fs.existsSync(p)) return p;
      }
    }
  }
  return "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
}

const REMOTIVE_URL = "https://remotive.com/remote/jobs/supply-chain/supply-chain-manager-101";
const REMOTIVE_ENG = "https://remotive.com/remote/jobs/eng/software-engineer-9";
const REMOTEOK_URL = "https://remoteok.com/remote-jobs/supply-chain-analyst-acme-202";
const REMOTEOK_SALES = "https://remoteok.com/remote-jobs/account-executive-acme-203";
const WEB_LINKEDIN = "https://linkedin.com/jobs/view/supply-chain-manager-at-acme-123";
const WEB_SHINE = "https://shine.com/jobs/supply-chain-manager/acme/456";
const WEB_LISTING = "https://linkedin.com/jobs/search?keywords=supply+chain";

const remotive = {
  jobs: [
    {
      id: 101,
      url: REMOTIVE_URL,
      title: "Supply Chain Manager",
      company_name: "Northwind Logistics",
      candidate_required_location: "India",
      description: "<p>Own procurement and planning across factories.</p>",
      publication_date: "2026-11-20T10:00:00Z",
      salary: "$80k–$100k",
      category: "Supply Chain",
      job_type: "full_time",
    },
    {
      id: 9,
      url: REMOTIVE_ENG,
      title: "Senior Software Engineer",
      company_name: "Acme",
      candidate_required_location: "India",
      description: "React and TypeScript.",
      publication_date: "2026-11-30T00:00:00Z",
    },
  ],
};

const remoteok = [
  { legal: "attribution" },
  {
    id: 202,
    url: REMOTEOK_URL,
    position: "Supply Chain Analyst",
    company: "Acme",
    location: "India",
    description: "ERP, forecasting and Excel.",
    date: "2026-11-25T00:00:00Z",
    salary_min: 70000,
    salary_max: 90000,
    tags: ["supply chain", "excel"],
  },
  {
    id: 203,
    url: REMOTEOK_SALES,
    position: "Account Executive",
    company: "Acme",
    location: "US Only",
    description: "Sell software.",
    date: "2026-11-29T00:00:00Z",
    tags: ["sales"],
  },
];

const keenable = {
  mode: "realtime",
  results: [
    {
      title: "Supply Chain Manager at Acme | LinkedIn Jobs",
      url: WEB_LINKEDIN,
      snippet: "Lead procurement and planning. Remote optional.",
      published_at: "2026-11-28T00:00:00Z",
    },
    {
      title: "Supply Chain Manager Job in Acme at Pune – Shine.com",
      url: WEB_SHINE,
      snippet: "Planning and procurement for a growing manufacturer.",
      published_at: "2026-11-27T00:00:00Z",
    },
    {
      title: "11,000+ Supply Chain Jobs in India | LinkedIn",
      url: WEB_LISTING,
      snippet: "Browse jobs.",
    },
  ],
};

const rankPayload = {
  matches: [
    { id: "remotive:101", score: 88, why: "Direct title and procurement match.", gaps: ["No aerospace"], keywords: ["SAP"] },
    { url: WEB_LINKEDIN, score: 76, why: "Good title match.", gaps: ["No ERP"] },
    { url: "https://evil.example/job", score: 99, why: "Invented job, must be dropped." },
  ],
};

let BASE = "";
const seen = { keenable: [], llm: [] };

(async () => {
  fs.mkdirSync(profileDir, { recursive: true });
  const server = http.createServer((req, res) => {
    const cors = {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Keenable-Title",
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    };
    if (req.method === "OPTIONS") {
      res.writeHead(204, cors);
      res.end();
      return;
    }
    const sendJson = (obj) => {
      res.writeHead(200, Object.assign({ "Content-Type": "application/json" }, cors));
      res.end(JSON.stringify(obj));
    };
    if (req.method === "GET" && /\/remotive/.test(req.url || "")) return sendJson(remotive);
    if (req.method === "GET" && /\/remoteok/.test(req.url || "")) return sendJson(remoteok);
    if (req.method === "POST" && /\/keenable/.test(req.url || "")) {
      let raw = "";
      req.on("data", (c) => { raw += c; });
      req.on("end", () => {
        let body = {};
        try { body = JSON.parse(raw); } catch {}
        seen.keenable.push({ body, title: req.headers["x-keenable-title"] });
        sendJson(keenable);
      });
      return;
    }
    if (req.method === "POST" && /\/chat\/completions$/.test(req.url || "")) {
      let raw = "";
      req.on("data", (c) => { raw += c; });
      req.on("end", () => {
        let body = {};
        try { body = JSON.parse(raw); } catch {}
        seen.llm.push(body);
        sendJson({ choices: [{ message: { role: "assistant", content: JSON.stringify(rankPayload) } }] });
      });
      return;
    }
    res.writeHead(404, cors);
    res.end("not found");
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  BASE = "http://127.0.0.1:" + server.address().port;

  const chrome = process.env.CHROME || findChromium();
  const port = 9823 + Math.floor(Math.random() * 200);
  const proc = spawn(chrome, [
    ...(process.env.OF_HEADED ? [] : ["--headless=new"]),
    "--remote-debugging-port=" + port,
    "--user-data-dir=" + profileDir,
    "--disable-extensions-except=" + ext,
    "--load-extension=" + ext,
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-gpu",
    "--disable-background-timer-throttling",
    "--disable-renderer-backgrounding",
    "--disable-backgrounding-occluded-windows",
    "about:blank",
  ], { stdio: "ignore" });

  const BASE_CDP = "http://127.0.0.1:" + port;
  const jget = async (p, opts) => (await fetch(BASE_CDP + p, opts)).json();
  const waitFor = async (fn, ms, label) => {
    const end = Date.now() + ms;
    let last;
    while (Date.now() < end) {
      try { last = await fn(); if (last) return last; } catch (e) { last = e; }
      await sleep(200);
    }
    throw new Error("timeout: " + label + " (last=" + JSON.stringify(last) + ")");
  };

  let ws;
  let extId = "";
  {
    const targets = await waitFor(async () => {
      const list = await jget("/json/list");
      return list.some((t) => t.type === "service_worker" && /chrome-extension:/.test(t.url) && /\/src\/background\.js$/.test(t.url)) ? list : null;
    }, 20000, "extension service worker");
    const sw = targets.find((t) => t.type === "service_worker" && /chrome-extension:/.test(t.url) && /\/src\/background\.js$/.test(t.url));
    extId = new URL(sw.url).host;
    const tab = await jget("/json/new?" + encodeURIComponent("about:blank"), { method: "PUT" });
    ws = new WebSocket(tab.webSocketDebuggerUrl);
    await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  }

  let msgId = 0;
  const pending = new Map();
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) {
      const p = pending.get(m.id);
      pending.delete(m.id);
      if (m.error) p.reject(new Error(JSON.stringify(m.error)));
      else p.resolve(m.result);
    }
  };
  const send = (method, params) => new Promise((resolve, reject) => {
    const id = ++msgId;
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params }));
  });
  const evaluate = async (expression) => {
    const r = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error("page exception: " + JSON.stringify(r.exceptionDetails).slice(0, 500));
    return r.result && r.result.value;
  };
  const waitEval = (expr, ms, label) => waitFor(async () => (await evaluate(expr)) || false, ms, label);

  let checks = 0;
  let fails = 0;
  const check = (name, ok, got) => {
    checks++;
    if (!ok) fails++;
    console.log((ok ? "PASS  " : "FAIL  ") + name + (ok ? "" : "  " + JSON.stringify(got == null ? "" : got)));
  };

  const profile = {
    firstName: "Alex",
    lastName: "Example",
    email: "alex@example.com",
    phone: "5550100",
    title: "Supply Chain Manager",
    company: "Northwind",
    city: "Pune",
    country: "India",
    skills: "procurement, planning, ERP",
    yearsExperience: "8",
    resumeText: "Alex Example — supply chain leader. alex@example.com 5550100. Built planning models.",
    workHistory: [{ company: "Northwind", title: "Supply Chain Manager", from: "2021", to: "Present" }],
    educationHistory: [],
  };
  const settings = {
    provider: "mercury",
    baseUrl: BASE + "/v1",
    apiKey: "fake-jobs-key",
    model: "fake-mercury",
    aiAnswersEnabled: true,
    providerConfigs: { mercury: { baseUrl: BASE + "/v1", apiKey: "fake-jobs-key", model: "fake-mercury" } },
  };
  const prefs = {
    titles: "Supply Chain Manager",
    keywords: "procurement, planning",
    location: "India",
    remoteOnly: false,
    limit: 20,
    rankLimit: 10,
    maxAgeDays: 90,
    endpoints: { remotive: BASE + "/remotive", remoteok: BASE + "/remoteok", keenable: BASE + "/keenable" },
  };

  try {
    await send("Runtime.enable");
    await send("Page.enable");

    await send("Page.navigate", { url: "chrome-extension://" + extId + "/dashboard.html" });
    await waitEval("document.readyState==='complete' && !!document.getElementById('tab-find')", 20000, "dashboard load");
    await evaluate(`new Promise(r => chrome.storage.local.clear(() => chrome.storage.local.set(${JSON.stringify({
      profile, settings, jobSearchPrefs: prefs, jobs: {}, answers: {},
    })}, r)))`);
    await send("Page.reload", { ignoreCache: true });
    await waitEval("document.readyState==='complete' && document.getElementById('jobTitles').value.length>0", 20000, "dashboard reload");

    check("find jobs tab is present", await evaluate(`!!document.querySelector('.tab[data-tab="find"]')`));
    check("preferences come from the profile", await evaluate(`document.getElementById('jobTitles').value`) === "Supply Chain Manager");
    await evaluate(`document.querySelector('.tab[data-tab="find"]').click()`);
    check("find jobs tab opens", await evaluate(`document.getElementById('tab-find').hidden === false`));

    await evaluate(`document.getElementById('findJobs').click()`);
    await waitEval("document.querySelectorAll('#jobResults .job-card').length >= 4", 25000, "job cards");
    const cards = await evaluate(`(() => ({
      count: document.querySelectorAll('#jobResults .job-card').length,
      text: document.getElementById('jobResults').textContent,
      status: document.getElementById('jobStatus').textContent,
    }))()`);
    check("four matching cards render", cards.count === 4, cards.count);
    check("unrelated software job is filtered", !/Senior Software Engineer/.test(cards.text), cards.text.slice(0, 300));
    check("listing page is filtered", !/11,000\+/.test(cards.text));
    check("status reports the count", /4 jobs/.test(cards.status), cards.status);
    check("Keenable gets the app title", seen.keenable.length === 1 && seen.keenable[0].title === "OpenFill", seen.keenable.map((k) => k.title));
    check("Keenable gets a quoted role query", seen.keenable.length === 1 && /"Supply Chain Manager"/.test(seen.keenable[0].body.query || ""), seen.keenable[0] && seen.keenable[0].body.query);

    await evaluate(`document.getElementById('rankJobs').click()`);
    await waitEval("document.querySelectorAll('#jobResults .score').length >= 2", 25000, "ranked scores");
    const ranked = await evaluate(`(() => ({
      scores: [...document.querySelectorAll('#jobResults .score')].map(e => Number(e.textContent)),
      text: document.getElementById('jobResults').textContent,
      status: document.getElementById('jobStatus').textContent,
    }))()`);
    check("scores render best first", ranked.scores[0] === 88 && ranked.scores[1] === 76, ranked.scores);
    check("ranking explains the fit", /Direct title and procurement match/.test(ranked.text), ranked.text.slice(0, 300));
    check("invented job is never rendered", !/evil\.example/.test(ranked.text));

    const llm = seen.llm[0];
    const allLlmText = llm && Array.isArray(llm.messages) ? llm.messages.map((m) => m.content).join("\n") : "";
    check("ranking prompt forbids invented jobs", /Never invent/i.test(allLlmText));
    check("ranking prompt carries no email", !allLlmText.includes("alex@example.com"));
    check("ranking prompt carries no phone", !allLlmText.includes("5550100"));

    await evaluate(`document.querySelector('#jobResults .track').click()`);
    await sleep(400);
    const tracked = await evaluate(`new Promise(r => chrome.storage.local.get(['jobs'], v => r(v.jobs || {})))`);
    const trackedList = Object.values(tracked);
    check("track creates one saved job", trackedList.length === 1 && trackedList[0].status === "saved", trackedList);
    check("track keeps the job-search source", trackedList[0] && /^Job search · /.test(trackedList[0].provider), trackedList[0] && trackedList[0].provider);

    await evaluate(`document.querySelector('.tab[data-tab="apps"]').click()`);
    await sleep(300);
    const apps = await evaluate(`(() => ({
      rows: document.querySelectorAll('#rows tr').length,
      text: document.getElementById('rows').textContent,
    }))()`);
    check("tracked job appears in Applications", apps.rows === 1 && /Northwind|Supply Chain/.test(apps.text), apps);

    console.log("\n" + (fails ? fails + " FAILED of " + checks : "ALL JOB SEARCH E2E CHECKS PASSED (" + checks + ")"));
    process.exitCode = fails ? 1 : 0;
  } finally {
    try { ws && ws.close(); } catch {}
    try { proc.kill(); } catch {}
    try { server.close(); } catch {}
    await sleep(400);
    try { fs.rmSync(profileDir, { recursive: true, force: true }); } catch {}
  }
})().catch((e) => {
  console.error("E2E ERROR:", e && e.stack || e);
  process.exit(1);
});
