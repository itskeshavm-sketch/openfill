/* End-to-end check for repeated employer/education blocks.
 * Serves tools/test-form.html, loads the unpacked extension in Playwright
 * Chromium, seeds a profile with structured history, clicks Fill fields, and
 * asserts each "Previous Employer N" block received its own row.
 * Run: node tools/e2e-form.js
 */
const fs = require("fs");
const path = require("path");
const os = require("os");
const http = require("http");
const { spawn } = require("child_process");

const root = path.join(__dirname, "..");
const ext = path.join(root, "extension");
const PORT = 8790 + Math.floor(Math.random() * 100);
const BASE = "http://127.0.0.1:" + PORT + "/";
const profileDir = path.join(os.tmpdir(), "of-form-e2e-" + Date.now());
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

const workHistory = [
  {
    company: "Global PE & VC-Backed Consumer and F&B Enterprise",
    title: "Director – Supply Chain Management / CSCO",
    start: "Dec 2025", end: "Present",
    summary: "Own strategic sourcing and commodity procurement across a national network.",
  },
  {
    company: "McCain Foods",
    title: "Director – SCM Projects (APAC & South Africa)",
    start: "Feb 2023", end: "Dec 2025",
    summary: "Delivered India's first ASRS-automated warehouse and cold-chain visibility.",
  },
  {
    company: "Welspun Global Brands (Home Textiles)",
    title: "Vice President – Global Supply Chain Head",
    start: "Dec 2021", end: "Jan 2023",
    summary: "Built and scaled Welspun's global SCM organization and control tower.",
  },
  {
    company: "Dyson (India)",
    title: "Head of Supply Chain – India",
    start: "Aug 2017", end: "Dec 2021",
    summary: "Scaled warehousing, transportation, and the SCM operating model.",
  },
];

const profile = {
  fullName: "Sample Tester", firstName: "Sample", lastName: "Tester",
  email: "sample.tester@example.com", phone: "5550212345", phoneCode: "+971",
  city: "Sample Nagar", country: "India",
  school: "Sample Institute Mumbai (now Sample Institute Advanced)", degree: "M.S.",
  major: "Industrial Engineering/Operations", gradYear: "2003", gradMonth: "",
  currentCompany: workHistory[0].company, currentTitle: workHistory[0].title,
  yearsExperience: "24", skills: "S&OP, SAP, Kinaxis, Lean, RPA",
  resumeText: "Sample Tester — supply-chain executive. " + workHistory.map((w) => w.company + " " + w.title + " " + w.start + " " + w.end + " " + w.summary).join(" "),
  workHistory,
  educationHistory: [
    { school: "Sample Institute Mumbai (now Sample Institute Advanced)", degree: "M.S.", major: "Industrial Engineering/Operations", startYear: "", endYear: "2003", gpa: "" },
    { school: "Sample University", degree: "B.E.", major: "Mechanical Engineering", startYear: "", endYear: "", gpa: "" },
  ],
};

(async () => {
  fs.mkdirSync(profileDir, { recursive: true });
  const server = http.createServer((req, res) => {
    const html = fs.readFileSync(path.join(__dirname, "test-form.html"));
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
    res.end(html);
  });
  await new Promise((r) => server.listen(PORT, "127.0.0.1", r));

  const chrome = process.env.CHROME || findChromium();
  const port = 9423 + Math.floor(Math.random() * 200);
  const proc = spawn(chrome, [
    ...(process.env.OF_HEADED ? [] : ["--headless=new"]),
    "--remote-debugging-port=" + port,
    "--user-data-dir=" + profileDir,
    "--disable-extensions-except=" + ext,
    "--load-extension=" + ext,
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-gpu",
    "about:blank",
  ], { stdio: "ignore" });

  const BASE_CDP = "http://127.0.0.1:" + port;
  const jget = async (p, opts) => (await fetch(BASE_CDP + p, opts)).json();
  const waitFor = async (fn, ms, label) => {
    const end = Date.now() + ms;
    let last;
    while (Date.now() < end) {
      try { last = await fn(); if (last) return last; } catch (e) { last = e; }
      await sleep(250);
    }
    throw new Error("timeout: " + label + " (last=" + JSON.stringify(last) + ")");
  };

  let ws;
  {
    const targets = await waitFor(async () => {
      const list = await jget("/json/list");
      return list.some((t) => t.type === "service_worker" && /chrome-extension:/.test(t.url)) ? list : null;
    }, 20000, "extension service worker");
    const tab = await jget("/json/new?" + encodeURIComponent("chrome://extensions/"), { method: "PUT" });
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
    if (r.exceptionDetails) throw new Error("page exception: " + JSON.stringify(r.exceptionDetails).slice(0, 400));
    return r.result && r.result.value;
  };
  const waitEval = (expr, ms, label) => waitFor(async () => (await evaluate(expr)) || false, ms, label);

  const checks = [];
  const check = (name, ok, got) => {
    checks.push(ok);
    console.log((ok ? "PASS" : "FAIL") + "  " + name + (ok ? "" : "  (got: " + JSON.stringify(got) + ")"));
  };

  try {
    await send("Runtime.enable");
    await send("Page.enable");
    await sleep(1200);
    const info = await evaluate(`new Promise((resolve) => {
      chrome.developerPrivate.getExtensionsInfo({ includeDisabled: true, includeTerminated: true }, (items) => {
        resolve(items.map((i) => ({ id: i.id, name: i.name, path: i.path })));
      });
    })`);
    const mine = (info || []).find((i) => i.name && /OpenFill/i.test(i.name)) ||
      (info || []).find((i) => i.path && path.resolve(i.path) === path.resolve(ext));
    if (!mine) throw new Error("OpenFill extension not found: " + JSON.stringify(info).slice(0, 300));

    await send("Page.navigate", { url: "chrome-extension://" + mine.id + "/options.html" });
    await waitEval("document.readyState==='complete' && !!document.getElementById('provider')", 15000, "options load");
    await evaluate(`new Promise(r => chrome.storage.local.set({ profile: ${JSON.stringify(profile)} }, r))`);

    await send("Page.navigate", { url: BASE });
    await waitEval("document.readyState==='complete' && !!document.getElementById('prev3_company')", 15000, "test form load");
    await waitEval("!!document.getElementById('openfill-panel-root')", 15000, "OpenFill panel");
    await evaluate(`document.querySelector('#openfill-panel-root .of-fill').click()`);

    await waitEval("document.getElementById('prev3_company').value.length>0 && document.getElementById('prev3_company_summary').value.length>0", 40000, "history filled");
    await sleep(600);

    const got = await evaluate(`(() => {
      const v = (id) => (document.getElementById(id) || {}).value || '';
      const txt = (id) => { const el = document.getElementById(id); return el && el.selectedIndex >= 0 ? el.options[el.selectedIndex].textContent.trim() : ''; };
      return {
        currentCompany: v('employer_now'), currentTitle: v('job_title'), since: v('employer_since'),
        p1: { company: v('prev1_company'), title: v('prev1_title'), from: v('prev1_company_from'), to: v('prev1_company_to'), summary: v('prev1_company_summary'), ctc: v('prev1_company_ctc'), manager: v('prev1_company_manager'), type: v('prev1_company_type'), reason: v('prev1_company_reason') },
        p2: { company: v('prev2_company'), title: v('prev2_title'), from: v('prev2_company_from'), to: v('prev2_company_to'), summary: v('prev2_company_summary'), location: v('prev2_company_location') },
        p3: { company: v('prev3_company'), title: v('prev3_title'), from: v('prev3_company_from'), to: v('prev3_company_to'), summary: v('prev3_company_summary') },
        edu: { school: v('university'), degree: txt('level_of_education'), major: v('field_of_study'), year: v('passing_year'), gpa: v('cgpa') },
        overview: v('history_overview'), employerCount: v('employer_count'),
      };
    })()`);

    check("current employer filled", /Global PE/.test(got.currentCompany), got.currentCompany);
    check("current start month filled", got.since === "2025-12", got.since);
    check("previous 1 = McCain", got.p1.company === "McCain Foods", got.p1.company);
    check("previous 1 title", /SCM Projects/.test(got.p1.title), got.p1.title);
    check("previous 1 dates", got.p1.from === "2023-02" && got.p1.to === "2025-12", { from: got.p1.from, to: got.p1.to });
    check("previous 1 contributions", /ASRS/.test(got.p1.summary), got.p1.summary);
    check("previous 2 = Welspun", /Welspun/.test(got.p2.company), got.p2.company);
    check("previous 2 dates", got.p2.from === "2021-12" && got.p2.to === "2023-01", { from: got.p2.from, to: got.p2.to });
    check("previous 2 contributions", /control tower|SCM organization/i.test(got.p2.summary), got.p2.summary);
    check("previous 3 = Dyson", /Dyson/.test(got.p3.company), got.p3.company);
    check("previous 3 dates", got.p3.from === "2017-08" && got.p3.to === "2021-12", { from: got.p3.from, to: got.p3.to });
    check("previous 3 contributions", /warehousing/i.test(got.p3.summary), got.p3.summary);
    check("no invented CTC", got.p1.ctc === "", got.p1.ctc);
    check("no invented manager", got.p1.manager === "", got.p1.manager);
    check("no invented employment type", got.p1.type === "", got.p1.type);
    check("no invented reason for leaving", got.p1.reason === "", got.p1.reason);
    check("no invented work location", got.p2.location === "", got.p2.location);
    check("education school", /Sample Institute/.test(got.edu.school), got.edu.school);
    check("education degree is master's", /master/i.test(got.edu.degree), got.edu.degree);
    check("education year", got.edu.year === "2003", got.edu.year);
    check("history overview not mis-filled as a title", got.overview === "", got.overview);
    check("employer count left manual", got.employerCount === "", got.employerCount);

    const fail = checks.filter((x) => !x).length;
    console.log("\n" + (fail ? fail + " FAILED of " + checks.length : "ALL FORM-HISTORY CHECKS PASSED (" + checks.length + ")"));
    process.exitCode = fail ? 1 : 0;
  } finally {
    try { ws && ws.close(); } catch {}
    try { proc.kill(); } catch {}
    server.close();
    await sleep(400);
    try { fs.rmSync(profileDir, { recursive: true, force: true }); } catch {}
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
