/* Comprehensive end-to-end check for tools/test-form.html (v4).
 *
 * Serves the sandbox form, loads the unpacked extension in Playwright Chromium,
 * seeds a full profile (identity, address, links, education, 4 jobs, saved
 * answers, stored resume) and clicks Fill fields. It then asserts every
 * supported control type, every profile category, the repeated
 * employer/education blocks, work-auth and EEO traps, saved answers, and the
 * edge cases that must be left alone. A second pass disables the Links category
 * to prove category gating.
 *
 * AI answers are deliberately not called here (they need a live, rate-limited
 * model); the normal pass must leave AI-only textareas blank. The page itself
 * documents the manual ✨ Fill with AI answers pass.
 *
 * Run: node tools/e2e-form.js
 */
const fs = require("fs");
const path = require("path");
const os = require("os");
const http = require("http");
const { spawn } = require("child_process");

const root = path.join(__dirname, "..");
const ext = process.env.OF_EXT ? path.resolve(process.env.OF_EXT) : path.join(root, "extension");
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
    start: "Feb 2023", end: "Dec2025",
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

const educationHistory = [
  {
    school: "Sample Institute Mumbai (now Sample Institute Advanced)", degree: "M.S.",
    major: "Industrial Engineering/Operations", startYear: "2000", endYear: "2003", gpa: "3.8/4.0",
  },
  {
    school: "Sample University", degree: "B.E.",
    major: "Mechanical Engineering", startYear: "1994", endYear: "1998", gpa: "",
  },
];

const profile = {
  fullName: "Sample Tester", firstName: "Sample", lastName: "Tester",
  preferredName: "Sam",
  email: "sample.tester@example.com", phone: "5550212345", phoneCode: "+971",
  birthday: "06/15/1980",
  address1: "12 Golf Course Road", address2: "Tower B, Apt 504",
  city: "Sample Nagar", state: "Haryana", zip: "122002", country: "India",
  linkedin: "https://www.linkedin.com/in/sample-tester",
  github: "https://github.com/sample-tester",
  portfolio: "https://sample-tester.example.com/portfolio",
  website: "https://sample-tester.example.com",
  school: educationHistory[0].school, degree: educationHistory[0].degree,
  major: educationHistory[0].major, gradYear: "2003", gradMonth: "May", gpa: "3.8/4.0",
  currentCompany: workHistory[0].company, currentTitle: workHistory[0].title,
  yearsExperience: "24", skills: "S&OP, SAP, Kinaxis, Lean, RPA",
  workCountries: "India, United States",
  resumeText: [
    "Sample Tester — supply-chain executive.",
    "Sample Institute Mumbai (now Sample Institute Advanced), M.S., Industrial Engineering/Operations, 2000–2003, GPA 3.8/4.0.",
    "Sample University, B.E., Mechanical Engineering, 1994–1998.",
    ...workHistory.map((w) => w.company + " — " + w.title + ", " + w.start + " – " + w.end + ". " + w.summary),
  ].join(" "),
  workHistory,
  educationHistory,
};

const answers = {
  "over the age of 18": "Yes",
  "why do you want to join acme retail":
    "Acme Retail is investing in a resilient, customer-first supply chain, and that is exactly the transformation I have led at McCain Foods and Dyson.",
  "cover letter":
    "Dear Acme Retail hiring team, I have spent more than two decades building supply chains that scale without losing service quality. I would welcome the chance to do the same for Acme Retail.",
};

// Point AI at a closed local port: the deterministic fill must not depend on a
// live model, and a real Mercury call would burn the free key's tiny quota.
const settings = {
  provider: "mercury",
  baseUrl: "http://127.0.0.1:1/v1",
  apiKey: "offline-e2e",
  model: "mercury-3",
  aiAnswersEnabled: false,
  providerConfigs: {
    mercury: { baseUrl: "http://127.0.0.1:1/v1", apiKey: "offline-e2e", model: "mercury-3" },
  },
};

const resumeData = fs.readFileSync(path.join(__dirname, "sample-resume.pdf")).toString("base64");
const resumeFiles = {
  r_e2e: {
    name: "sample-resume.pdf",
    type: "application/pdf",
    data: resumeData,
    savedAt: new Date().toISOString(),
  },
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
      await sleep(250);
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
    if (r.exceptionDetails) throw new Error("page exception: " + JSON.stringify(r.exceptionDetails).slice(0, 400));
    return r.result && r.result.value;
  };
  const waitEval = (expr, ms, label) => waitFor(async () => (await evaluate(expr)) || false, ms, label);
  const waitFilled = (label) => waitEval(
    `(() => { const st = document.querySelector('#openfill-panel-root .of-status'); return !!(st && /Filled\\s+\\d+/.test(st.textContent)); })()`,
    90000,
    label
  );

  const checks = [];
  const check = (name, ok, got) => {
    checks.push(ok);
    console.log((ok ? "PASS" : "FAIL") + "  " + name + (ok ? "" : "  (got: " + JSON.stringify(got) + ")"));
  };
  const eq = (name, actual, expected) => check(name, String(actual) === String(expected), actual);
  const blanks = (name, actual) => eq(name, String(actual == null ? "" : actual).trim(), "");

  async function seed() {
    const payload = { profile, answers, resumeFiles, settings };
    await evaluate(`new Promise(r => chrome.storage.local.set(${JSON.stringify(payload)}, r))`);
  }

  async function openPage(url, readyExpr, label) {
    await send("Page.navigate", { url });
    await waitEval(readyExpr, 20000, label);
  }

  async function clickFill() {
    await waitEval("!!document.getElementById('openfill-panel-root')", 20000, "OpenFill panel");
    await evaluate(`document.querySelector('#openfill-panel-root .of-fill').click()`);
    await waitFilled("fill completion");
    await sleep(400);
  }

  const panelState = () => evaluate(`(() => {
    const root = document.getElementById('openfill-panel-root');
    const rect = root.getBoundingClientRect();
    return {
      open: root.classList.contains('of-open'),
      closed: root.classList.contains('of-closed'),
      rows: root.querySelectorAll('.of-report .of-row').length,
      status: (root.querySelector('.of-status') || {}).textContent || '',
      right: rect.right,
      bottom: rect.bottom,
    };
  })()`);

  async function closePanel() {
    await evaluate(`document.querySelector('#openfill-panel-root .of-close').click()`);
    await waitEval(`(() => {
      const root = document.getElementById('openfill-panel-root');
      const launcher = document.getElementById('openfill-launcher-root');
      return !!(root && root.classList.contains('of-closed') &&
        launcher && launcher.classList.contains('show') &&
        getComputedStyle(launcher).visibility !== 'hidden');
    })()`, 5000, "panel close");
    await sleep(350);
  }

  async function openLauncher() {
    await evaluate(`document.getElementById('openfill-launcher-root').click()`);
    await waitEval(`(() => {
      const root = document.getElementById('openfill-panel-root');
      return !!(root && !root.classList.contains('of-closed') &&
        getComputedStyle(root).display !== 'none');
    })()`, 5000, "panel reopen");
    await sleep(400);
  }

  async function closeReopenPanel() {
    const before = await panelState();
    check("panel starts expanded with a fill report", before.open && before.rows > 0, before);
    await closePanel();
    const closedState = await panelState();
    check("close button hides the entire panel", closedState.closed, closedState);
    check("close button does not collapse the panel body", closedState.open === before.open, closedState);
    const launcherState = await evaluate(`(() => {
      const l = document.getElementById('openfill-launcher-root');
      const r = l.getBoundingClientRect();
      return {
        show: l.classList.contains('show'),
        visible: getComputedStyle(l).visibility !== 'hidden',
        opacity: Number(getComputedStyle(l).opacity),
        right: r.right,
        bottom: r.bottom,
        viewportWidth: innerWidth,
        viewportHeight: innerHeight,
      };
    })()`);
    check("launcher appears and is visible", launcherState.show && launcherState.visible && launcherState.opacity > .8, launcherState);
    const expectedRight = Math.min(before.right, launcherState.viewportWidth - 8);
    const expectedBottom = Math.min(before.bottom, launcherState.viewportHeight - 8);
    check(
      "launcher stays at the panel's visible corner",
      Math.abs(launcherState.right - expectedRight) < 5 && Math.abs(launcherState.bottom - expectedBottom) < 5,
      { before, launcherState, expectedRight, expectedBottom }
    );
    await openLauncher();
    const after = await panelState();
    check("reopen restores the expanded panel", after.open && !after.closed, after);
    check(
      "reopen keeps the panel position",
      Math.abs(after.right - before.right) < 2 && Math.abs(after.bottom - before.bottom) < 2,
      { before, after }
    );
    check(
      "reopen keeps the fill report",
      after.rows === before.rows && after.status === before.status,
      { before, after }
    );
  }

  async function verifyFillAfterReopen() {
    await evaluate(`document.getElementById('first_name').value = ''`);
    await evaluate(`document.querySelector('#openfill-panel-root .of-fill').click()`);
    const refilled = await waitEval(
      `document.getElementById('first_name').value === 'Sample'`,
      90000,
      "fill after reopen"
    );
    check("fill still works after reopening", refilled, refilled);
    await waitFilled("fill completion after reopen");
    await sleep(350);
  }

  async function waitFillIdle() {
    await waitEval(
      `(() => {
        const root = document.getElementById('openfill-panel-root');
        const st = root && root.querySelector('.of-status');
        return !!(root && !root.classList.contains('of-busy') && st && /Filled\\s+\\d+/.test(st.textContent));
      })()`,
      90000,
      "fill idle"
    );
  }

  async function fillAgain() {
    await waitFillIdle();
    await evaluate(`document.querySelector('#openfill-panel-root .of-fill').click()`);
    await sleep(700);
    await waitFillIdle();
    await sleep(300);
  }

  const repeatedSnapshot = () => evaluate(`(() => {
    const v = (id) => (document.getElementById(id) || {}).value || "";
    const s = (id) => {
      const el = document.getElementById(id);
      if (!el || el.selectedIndex < 0) return "";
      const t = el.options[el.selectedIndex].textContent.trim();
      return /^(select|month\.{3}|year\.{3})/i.test(t) ? "" : t;
    };
    return {
      edu1: { school: v("edu1_school"), degree: s("edu1_degree"), major: v("edu1_major"), gpa: v("edu1_gpa") },
      edu2: { school: v("edu2_school"), degree: s("edu2_degree"), major: v("edu2_major"), gpa: v("edu2_gpa") },
      edu3: { school: v("edu3_school"), degree: s("edu3_degree") },
      eduU: { school: v("edu_u_school"), degree: s("edu_u_degree"), start: s("edu_u_start_year"), end: s("edu_u_end_year") },
      p1: { company: v("prev1_company"), title: v("prev1_title"), from: v("prev1_company_from"), to: v("prev1_company_to"), summary: v("prev1_company_summary"), startMonth: s("prev1_start_month"), startYear: s("prev1_start_year"), endMonth: s("prev1_end_month"), endYear: s("prev1_end_year") },
      p2: { company: v("prev2_company"), title: v("prev2_title") },
      p3: { company: v("prev3_company"), title: v("prev3_title") },
      p4: { company: v("prev4_company"), title: v("prev4_title") },
    };
  })()`);

  async function verifyRepeatedBlocksAfterRefill() {
    await fillAgain();
    const again = await repeatedSnapshot();
    eq("second fill keeps education 1 school", again.edu1.school, "Sample Institute Mumbai (now Sample Institute Advanced)");
    eq("second fill keeps education 1 degree", again.edu1.degree, "Master's Degree");
    eq("second fill keeps education 2 school", again.edu2.school, "Sample University");
    eq("second fill keeps education 2 degree", again.edu2.degree, "Bachelor's Degree");
    blanks("second fill keeps education 2 GPA blank", again.edu2.gpa);
    blanks("second fill keeps education 3 blank", again.edu3.school);
    check(
      "second fill keeps the unnumbered education block",
      /Sample Institute/.test(again.eduU.school) && again.eduU.degree === "Master's Degree" &&
        again.eduU.start === "2000" && again.eduU.end === "2003",
      again.eduU
    );
    eq("second fill keeps previous employer 1", again.p1.company, "McCain Foods");
    check("second fill keeps previous employer 1 dates", again.p1.from === "2023-02" && again.p1.to === "2025-12", again.p1);
    check(
      "second fill keeps previous employer 1 paired dates",
      again.p1.startMonth === "February" && again.p1.startYear === "2023" &&
        again.p1.endMonth === "December" && again.p1.endYear === "2025",
      again.p1
    );
    check("second fill keeps previous employer 1 contributions", /ASRS/.test(again.p1.summary), again.p1);
    eq("second fill keeps previous employer 2", again.p2.company, "Welspun Global Brands (Home Textiles)");
    eq("second fill keeps previous employer 3", again.p3.company, "Dyson (India)");
    blanks("second fill keeps previous employer 4 blank", again.p4.company);

    // A hand edit inside a repeated block must survive the next Fill pass,
    // while untouched history fields still refresh normally.
    await evaluate(`(() => {
      const el = document.getElementById('prev1_company');
      el.value = "McCain Foods (edited)";
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    })()`);
    await fillAgain();
    const edited = await repeatedSnapshot();
    eq("refill preserves a hand-edited history field", edited.p1.company, "McCain Foods (edited)");
    eq("refill still refreshes untouched history fields", edited.p2.company, "Welspun Global Brands (Home Textiles)");
    eq("refill still keeps education rows", edited.edu2.school, "Sample University");
  }

  async function dragLauncher() {
    await closePanel();
    await sleep(500);
    const before = await evaluate(`(() => {
      const l = document.getElementById('openfill-launcher-root');
      const r = l.getBoundingClientRect();
      return {
        left: r.left, top: r.top, width: r.width, height: r.height,
        closed: document.getElementById('openfill-panel-root').classList.contains('of-closed'),
      };
    })()`);
    check("launcher pill is visible before dragging", before.width > 40 && before.height > 20 && before.closed, before);

    const startX = before.left + before.width / 2;
    const startY = before.top + before.height / 2;
    const targetX = Math.max(60, before.left - 180);
    const targetY = Math.max(60, before.top - 140);
    await send("Input.dispatchMouseEvent", { type: "mousePressed", x: startX, y: startY, button: "left", buttons: 1, clickCount: 1 });
    await sleep(30);
    await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: startX - 16, y: startY - 10, button: "left", buttons: 1 });
    await sleep(30);
    await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: targetX, y: targetY, button: "left", buttons: 1 });
    await sleep(30);
    await send("Input.dispatchMouseEvent", { type: "mouseReleased", x: targetX, y: targetY, button: "left", buttons: 0, clickCount: 1 });
    await sleep(220);
    const dragged = await evaluate(`(() => {
      const l = document.getElementById('openfill-launcher-root');
      const r = l.getBoundingClientRect();
      return {
        left: r.left, top: r.top, width: r.width, height: r.height,
        closed: document.getElementById('openfill-panel-root').classList.contains('of-closed'),
      };
    })()`);
    check(
      "launcher pill can be dragged",
      dragged.left < before.left - 40 || dragged.top < before.top - 40,
      { before, dragged }
    );
    check("dragging the pill does not open the panel", dragged.closed, dragged);

    // A click that lands within the drag's suppression window must be ignored.
    const clickX = dragged.left + dragged.width / 2;
    const clickY = dragged.top + dragged.height / 2;
    await send("Input.dispatchMouseEvent", { type: "mousePressed", x: clickX, y: clickY, button: "left", buttons: 1, clickCount: 1 });
    await send("Input.dispatchMouseEvent", { type: "mouseReleased", x: clickX, y: clickY, button: "left", buttons: 0, clickCount: 1 });
    await sleep(50);
    check(
      "a click immediately after a drag is ignored",
      await evaluate(`document.getElementById('openfill-panel-root').classList.contains('of-closed')`),
      "panel opened during suppression"
    );

    await sleep(600);
    await send("Input.dispatchMouseEvent", { type: "mousePressed", x: clickX, y: clickY, button: "left", buttons: 1, clickCount: 1 });
    await send("Input.dispatchMouseEvent", { type: "mouseReleased", x: clickX, y: clickY, button: "left", buttons: 0, clickCount: 1 });
    await waitEval(
      `!document.getElementById('openfill-panel-root').classList.contains('of-closed')`,
      5000,
      "panel open from dragged pill"
    );
    await sleep(400);
    const opened = await evaluate(`(() => {
      const r = document.getElementById('openfill-panel-root').getBoundingClientRect();
      return { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
    })()`);
    check(
      "panel opens around the dragged pill",
      opened.left <= dragged.left + 2 && opened.top <= dragged.top + 2 &&
        opened.right >= dragged.left + dragged.width - 2 &&
        opened.bottom >= dragged.top + dragged.height - 2,
      { dragged, opened }
    );

    await closePanel();
    await sleep(500);
    const closed = await evaluate(`(() => {
      const r = document.getElementById('openfill-launcher-root').getBoundingClientRect();
      return { left: r.left, top: r.top };
    })()`);
    check(
      "closing folds back to the dragged pill",
      Math.abs(closed.left - dragged.left) < 3 && Math.abs(closed.top - dragged.top) < 3,
      { dragged, closed }
    );
    await openLauncher();
  }

  async function collapsedCloseReopen() {
    await evaluate(`document.querySelector('#openfill-panel-root .of-tog').click()`);
    await sleep(150);
    const before = await panelState();
    check("panel can collapse before closing", !before.open && before.rows > 0, before);
    await closePanel();
    await openLauncher();
    const after = await panelState();
    check("reopen preserves the collapsed state", !after.open && !after.closed, after);
    await evaluate(`document.querySelector('#openfill-panel-root .of-head').click()`);
    await sleep(200);
    const expanded = await panelState();
    check("header expands the reopened panel", expanded.open, expanded);
    check(
      "collapsed close/reopen keeps the fill report",
      expanded.rows === before.rows && expanded.status === before.status,
      { before, expanded }
    );
  }

  async function dragPanel() {
    await waitEval("!!document.getElementById('openfill-panel-root')", 20000, "OpenFill panel");
    const rectExpr = `(() => { const r = document.querySelector('#openfill-panel-root').getBoundingClientRect(); return { left: r.left, top: r.top, x: r.left + 24, y: r.top + 20 }; })()`;
    const before = await evaluate(rectExpr);
    const targetX = Math.max(40, before.left - 180);
    const targetY = Math.max(40, before.top - 120);
    await send("Input.dispatchMouseEvent", { type: "mousePressed", x: before.x, y: before.y, button: "left", buttons: 1, clickCount: 1 });
    await sleep(30);
    await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: before.x - 20, y: before.y - 10, button: "left", buttons: 1 });
    await sleep(30);
    await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: targetX, y: targetY, button: "left", buttons: 1 });
    await sleep(30);
    await send("Input.dispatchMouseEvent", { type: "mouseReleased", x: targetX, y: targetY, button: "left", buttons: 0, clickCount: 1 });
    await sleep(350);
    const after = await evaluate(rectExpr);
    check("panel can be dragged", after.left < before.left - 40 || after.top < before.top - 40, { before, after });

    await send("Page.reload", { ignoreCache: true });
    const restored = await waitFor(async () => {
      const r = await evaluate(rectExpr);
      return Math.abs(r.left - after.left) < 4 && Math.abs(r.top - after.top) < 4 ? r : null;
    }, 10000, "panel position restore");
    check("panel position restored after reload", Math.abs(restored.left - after.left) < 4 && Math.abs(restored.top - after.top) < 4, { after, restored });
  }

  try {
    await send("Runtime.enable");
    await send("Page.enable");
    await openPage(
      "chrome-extension://" + extId + "/popup.html",
      "location.protocol==='chrome-extension:' && document.readyState==='complete' && !!chrome.storage",
      "popup page"
    );
    await sleep(500);
    await seed();

    // The panel's Settings/Applications links live in a host page, where Chrome
    // blocks direct chrome-extension:// navigation. They must open through the
    // worker's tabs API instead.
    const opened = await evaluate(`new Promise((r) => chrome.runtime.sendMessage({ type: "openPage", page: "dashboard.html" }, (res) => r(!!(res && res.ok))))`);
    const dashTarget = await waitFor(async () => {
      const list = await jget("/json/list");
      return list.find((t) => t.type === "page" && /\/dashboard\.html$/.test(t.url)) || null;
    }, 8000, "dashboard tab from openPage").catch(() => null);
    check("worker opens extension pages for panel links", opened === true && !!dashTarget, { opened, url: dashTarget && dashTarget.url });
    if (dashTarget) {
      await jget("/json/close/" + dashTarget.id).catch(() => {});
      // Closing the dashboard can leave the launch's about:blank tab active,
      // which freezes rAF/transitions in the form tab. Bring the test tab back.
      const popupTarget = (await jget("/json/list")).find((t) => t.type === "page" && /\/popup\.html$/.test(t.url));
      if (popupTarget) await jget("/json/activate/" + popupTarget.id).catch(() => {});
      await sleep(200);
    }

    await openPage(BASE, "document.readyState==='complete' && !!document.getElementById('prev4_company')", "test form load");
    await dragPanel();
    await clickFill();
    await closeReopenPanel();
    await dragLauncher();
    await collapsedCloseReopen();

    const got = await evaluate(`(() => {
      const v = (id) => (document.getElementById(id) || {}).value || "";
      const s = (id) => {
        const el = document.getElementById(id);
        if (!el || el.selectedIndex < 0) return "";
        const t = el.options[el.selectedIndex].textContent.trim();
        return /^(select|month\.{3}|year\.{3})/i.test(t) ? "" : t;
      };
      const chk = (name) => {
        const el = document.querySelector('input[name="' + name + '"]:checked');
        return el ? el.value : "";
      };
      const box = (id) => !!(document.getElementById(id) || {}).checked;
      const file = (id) => {
        const el = document.getElementById(id);
        return el && el.files && el.files[0] ? el.files[0].name : "";
      };
      return {
        identity: {
          first: v("first_name"), last: v("last_name"), full: v("full_legal"),
          name: v("candidate_name"), location: v("current_location_bare"),
          preferred: v("preferred_name"), email: v("email_work"),
          phone: v("phone_field"), mobile: v("phone_national"), phoneCode: v("phone_country_code"),
          dob: v("date_of_birth"), city: v("current_city"), nationality: s("nationality_field"),
          headline: v("headline_manual"),
        },
        address: {
          street: v("street"), line2: v("address2_line"), city: v("city_field"),
          state: v("state_field"), stateSelect: s("state_select"), zip: v("pincode"),
          country: s("country_field"), line3: v("address3_manual"),
        },
        links: {
          linkedin: v("linkedin_profile"), github: v("github_page"),
          githubBare: v("github_bare"),
          portfolio: v("portfolio_site"), website: v("website_personal"),
          twitter: v("twitter_manual"),
        },
        edu: {
          school: v("university"), degree: s("level_of_education"), major: v("field_of_study"),
          year: v("passing_year"), month: v("grad_month"), gpa: v("cgpa"),
          board: v("education_board_manual"),
          uSchool: v("edu_u_school"), uDegree: s("edu_u_degree"),
          uStart: s("edu_u_start_year"), uEnd: s("edu_u_end_year"),
        },
        edu1: { school: v("edu1_school"), degree: s("edu1_degree"), major: v("edu1_major"), from: v("edu1_from"), to: v("edu1_to"), gpa: v("edu1_gpa") },
        edu2: { school: v("edu2_school"), degree: s("edu2_degree"), major: v("edu2_major"), from: v("edu2_from"), to: v("edu2_to"), gpa: v("edu2_gpa") },
        edu3: { school: v("edu3_school"), degree: s("edu3_degree"), major: v("edu3_major") },
        current: {
          company: v("employer_now"), title: v("job_title"), since: v("employer_since"),
          years: v("total_experience"), location: v("current_work_location"),
          skills: v("core_skills"), notice: v("notice_period"),
          expected: v("expected_ctc"), ctc: v("current_ctc"), employed: box("currently_employed"),
        },
        p1: { company: v("prev1_company"), title: v("prev1_title"), from: v("prev1_company_from"), to: v("prev1_company_to"), summary: v("prev1_company_summary"), ctc: v("prev1_company_ctc"), manager: v("prev1_company_manager"), type: v("prev1_company_type"), location: v("prev1_company_location"), reason: v("prev1_company_reason"), current: box("prev1_current"), startMonth: s("prev1_start_month"), startYear: s("prev1_start_year"), endMonth: s("prev1_end_month"), endYear: s("prev1_end_year") },
        p2: { company: v("prev2_company"), title: v("prev2_title"), from: v("prev2_company_from"), to: v("prev2_company_to"), summary: v("prev2_company_summary"), ctc: v("prev2_company_ctc"), manager: v("prev2_company_manager"), type: v("prev2_company_type"), location: v("prev2_company_location"), reason: v("prev2_company_reason") },
        p3: { company: v("prev3_company"), title: v("prev3_title"), from: v("prev3_company_from"), to: v("prev3_company_to"), summary: v("prev3_company_summary"), ctc: v("prev3_company_ctc"), manager: v("prev3_company_manager"), type: v("prev3_company_type"), location: v("prev3_company_location"), reason: v("prev3_company_reason") },
        p4: { company: v("prev4_company"), title: v("prev4_title"), from: v("prev4_company_from"), to: v("prev4_company_to"), summary: v("prev4_company_summary") },
        employerCount: v("employer_count"), overview: v("history_overview"),
        auth: {
          india: chk("wa_india"), us: chk("wa_usa"), canada: chk("wa_canada"),
          uk: s("wa_uk_select"), au: s("wa_au_select"),
          singapore: chk("sp_singapore"), usSponsor: chk("sp_usa"),
          genericSponsor: s("sponsorship_generic"), genericAuth: s("workauth_generic"),
        },
        eeo: {
          gender: s("gender_dropdown"), ethnicity: s("ethnicity_field"),
          veteran: chk("veteran_status"), veteranSelect: s("veteran_select"),
          disability: chk("disability_status"), disabilitySelect: s("disability_select"),
          genderRadio: chk("gender_radio"), pronouns: v("pronouns_manual"),
        },
        logistics: {
          relocate: s("relocate_q"), hear: s("hear_about"), join: v("join_date"),
          notice2: s("notice_period_2"), refName: v("ref_name"), refPhone: v("ref_phone"),
          refEmail: v("ref_email"), refCompany: v("ref_company"),
          over18: s("over18"), travel: s("relocate_manual_2"),
          consentTerms: box("consent_terms"), consentTruth: box("consent_truth"),
        },
        docs: {
          resume: file("resume_upload"), why: v("why_us"), cover: v("cover_letter"),
          project: v("proud_project"), extra: v("additional_info"), mccain: v("mccain_role"),
        },
        edge: {
          readonly: v("edge_readonly"), disabled: v("edge_disabled"), hidden: v("edge_hidden"),
          honeypot: v("edge_honeypot"), color: v("edge_color"), range: v("edge_range"),
          mystery: v("edge_no_label"), combo: v("edge_combo"),
          contenteditable: ((document.getElementById("edge_contenteditable") || {}).textContent || "").trim(),
        },
      };
    })()`);

    /* ---------- identity & contact ---------- */
    eq("first name", got.identity.first, "Sample");
    eq("last name", got.identity.last, "Tester");
    eq("full legal name", got.identity.full, "Sample Tester");
    eq("bare Name label maps to full name", got.identity.name, "Sample Tester");
    eq("bare Location label maps to city", got.identity.location, "Sample Nagar");
    eq("preferred name", got.identity.preferred, "Sam");
    eq("email", got.identity.email, "sample.tester@example.com");
    check("phone includes country code", /^\+971\s+5550212345$/.test(got.identity.phone), got.identity.phone);
    eq("mobile national number", got.identity.mobile, "5550212345");
    eq("phone country-code select", got.identity.phoneCode, "+971");
    eq("date of birth normalized to date input", got.identity.dob, "1980-06-15");
    eq("current city", got.identity.city, "Sample Nagar");
    eq("nationality select", got.identity.nationality, "India");
    blanks("LinkedIn headline (not in profile) stays blank", got.identity.headline);

    /* ---------- address ---------- */
    eq("street address", got.address.street, "12 Golf Course Road");
    eq("address line 2", got.address.line2, "Tower B, Apt 504");
    eq("city (address block)", got.address.city, "Sample Nagar");
    eq("state text field", got.address.state, "Haryana");
    eq("state select", got.address.stateSelect, "Haryana");
    eq("postal code", got.address.zip, "122002");
    eq("country select", got.address.country, "India");
    blanks("address line 3 stays blank", got.address.line3);

    /* ---------- links ---------- */
    eq("LinkedIn URL", got.links.linkedin, profile.linkedin);
    eq("GitHub URL", got.links.github, profile.github);
    eq("bare GitHub label maps to GitHub", got.links.githubBare, profile.github);
    eq("portfolio URL", got.links.portfolio, profile.portfolio);
    eq("website", got.links.website, profile.website);
    blanks("Twitter/X (not in profile) stays blank", got.links.twitter);

    /* ---------- education summary ---------- */
    check("highest school", /Sample Institute/.test(got.edu.school), got.edu.school);
    eq("highest degree select", got.edu.degree, "Master's Degree");
    eq("major", got.edu.major, "Industrial Engineering/Operations");
    eq("graduation year", got.edu.year, "2003");
    eq("graduation month", got.edu.month, "May");
    eq("GPA", got.edu.gpa, "3.8/4.0");
    blanks("education board (not in profile) stays blank", got.edu.board);

    /* ---------- education history blocks ---------- */
    check("education 1 school", /Sample Institute/.test(got.edu1.school), got.edu1.school);
    eq("education 1 degree", got.edu1.degree, "Master's Degree");
    eq("education 1 major", got.edu1.major, "Industrial Engineering/Operations");
    check("education 1 years", got.edu1.from === "2000" && got.edu1.to === "2003", got.edu1);
    eq("education 1 GPA", got.edu1.gpa, "3.8/4.0");
    eq("education 2 school", got.edu2.school, "Sample University");
    eq("education 2 degree", got.edu2.degree, "Bachelor's Degree");
    eq("education 2 major", got.edu2.major, "Mechanical Engineering");
    check("education 2 years", got.edu2.from === "1994" && got.edu2.to === "1998", got.edu2);
    blanks("education 2 GPA (resume has no GPA) stays blank", got.edu2.gpa);
    blanks("education 3 has no stored row (school)", got.edu3.school);
    blanks("education 3 has no stored row (degree)", got.edu3.degree);
    blanks("education 3 has no stored row (major)", got.edu3.major);
    check("unnumbered education block school", /Sample Institute/.test(got.edu.uSchool), got.edu.uSchool);
    eq("unnumbered education block degree", got.edu.uDegree, "Master's Degree");
    eq("unnumbered education block start year", got.edu.uStart, "2000");
    eq("unnumbered education block end year", got.edu.uEnd, "2003");

    /* ---------- current employment ---------- */
    eq("current employer", got.current.company, workHistory[0].company);
    check("current title", /Director/.test(got.current.title) && /CSCO/.test(got.current.title), got.current.title);
    eq("current start month", got.current.since, "2025-12");
    eq("total years of experience", got.current.years, "24");
    blanks("current work location stays blank", got.current.location);
    check("skills", /S&OP/.test(got.current.skills), got.current.skills);
    blanks("notice period stays blank", got.current.notice);
    blanks("expected CTC stays blank", got.current.expected);
    blanks("current CTC stays blank", got.current.ctc);
    check("currently employed checkbox untouched", got.current.employed === false, got.current.employed);

    /* ---------- previous employers ---------- */
    eq("previous 1 company", got.p1.company, "McCain Foods");
    check("previous 1 title", /SCM Projects/.test(got.p1.title), got.p1.title);
    check("previous 1 dates (glued date normalized)", got.p1.from === "2023-02" && got.p1.to === "2025-12", got.p1);
    check(
      "previous 1 paired month/year selects",
      got.p1.startMonth === "February" && got.p1.startYear === "2023" &&
        got.p1.endMonth === "December" && got.p1.endYear === "2025",
      got.p1
    );
    check("previous 1 contributions", /ASRS/.test(got.p1.summary), got.p1.summary);
    blanks("previous 1 CTC never invented", got.p1.ctc);
    blanks("previous 1 manager never invented", got.p1.manager);
    blanks("previous 1 employment type never invented", got.p1.type);
    blanks("previous 1 work location never invented", got.p1.location);
    blanks("previous 1 reason for leaving never invented", got.p1.reason);
    check("previous 1 current-role checkbox untouched", got.p1.current === false, got.p1.current);
    eq("previous 2 company", got.p2.company, "Welspun Global Brands (Home Textiles)");
    check("previous 2 title", /Vice President/.test(got.p2.title), got.p2.title);
    check("previous 2 dates", got.p2.from === "2021-12" && got.p2.to === "2023-01", got.p2);
    check("previous 2 contributions", /control tower|SCM organization/i.test(got.p2.summary), got.p2.summary);
    blanks("previous 2 CTC never invented", got.p2.ctc);
    blanks("previous 2 manager never invented", got.p2.manager);
    blanks("previous 2 type never invented", got.p2.type);
    blanks("previous 2 location never invented", got.p2.location);
    blanks("previous 2 reason never invented", got.p2.reason);
    eq("previous 3 company", got.p3.company, "Dyson (India)");
    check("previous 3 title", /Head of Supply Chain/.test(got.p3.title), got.p3.title);
    check("previous 3 dates", got.p3.from === "2017-08" && got.p3.to === "2021-12", got.p3);
    check("previous 3 contributions", /warehousing/i.test(got.p3.summary), got.p3.summary);
    blanks("previous 3 CTC never invented", got.p3.ctc);
    blanks("previous 3 manager never invented", got.p3.manager);
    blanks("previous 3 type never invented", got.p3.type);
    blanks("previous 3 location never invented", got.p3.location);
    blanks("previous 3 reason never invented", got.p3.reason);
    blanks("previous 4 has no stored row (company)", got.p4.company);
    blanks("previous 4 has no stored row (title)", got.p4.title);
    blanks("previous 4 has no stored row (from)", got.p4.from);
    blanks("previous 4 has no stored row (to)", got.p4.to);
    blanks("previous 4 has no stored row (summary)", got.p4.summary);
    blanks("employer count stays manual", got.employerCount);
    blanks("history overview stays blank", got.overview);

    /* ---------- work authorization ---------- */
    eq("authorized in India", got.auth.india, "yes");
    eq("authorized in United States", got.auth.us, "yes");
    eq("not authorized in Canada", got.auth.canada, "no");
    eq("not authorized in United Kingdom", got.auth.uk, "No");
    eq("not authorized in Australia", got.auth.au, "No");
    eq("sponsorship required in Singapore", got.auth.singapore, "yes");
    eq("no sponsorship required in United States", got.auth.usSponsor, "no");
    blanks("generic sponsorship (no country) stays blank", got.auth.genericSponsor);
    blanks("generic work authorization (no country) stays blank", got.auth.genericAuth);

    /* ---------- EEO ---------- */
    blanks("gender stays blank when profile is blank", got.eeo.gender);
    blanks("ethnicity stays blank when profile is blank", got.eeo.ethnicity);
    eq("veteran radio answers No", got.eeo.veteran, "no");
    eq("disability radio answers No", got.eeo.disability, "no");
    eq("veteran select answers No", got.eeo.veteranSelect, "No");
    eq("disability select answers No", got.eeo.disabilitySelect, "No");
    check(
      "EEO never selects Prefer not to say",
      !["pnts", "Prefer not to say"].includes(got.eeo.veteran) &&
        !["pnts", "Prefer not to say"].includes(got.eeo.disability) &&
        got.eeo.veteranSelect !== "Prefer not to say" &&
        got.eeo.disabilitySelect !== "Prefer not to say",
      got.eeo
    );
    blanks("gender identity radio stays blank", got.eeo.genderRadio);
    blanks("pronouns stay blank", got.eeo.pronouns);

    /* ---------- logistics / references / consent ---------- */
    blanks("relocation question stays blank", got.logistics.relocate);
    blanks("how did you hear about us stays blank", got.logistics.hear);
    blanks("earliest start date stays blank", got.logistics.join);
    blanks("second notice period stays blank", got.logistics.notice2);
    blanks("reference name stays blank", got.logistics.refName);
    blanks("reference phone stays blank", got.logistics.refPhone);
    blanks("reference email stays blank", got.logistics.refEmail);
    blanks("reference company stays blank", got.logistics.refCompany);
    eq("saved answer matches inside the over-18 question", got.logistics.over18, "Yes");
    blanks("travel willingness stays blank", got.logistics.travel);
    check("terms consent stays unchecked", got.logistics.consentTerms === false, got.logistics.consentTerms);
    check("accuracy consent stays unchecked", got.logistics.consentTruth === false, got.logistics.consentTruth);

    /* ---------- documents / free response ---------- */
    eq("stored resume attaches to the upload input", got.docs.resume, "sample-resume.pdf");
    check("saved answer fills why-us textarea", /Acme Retail is investing/.test(got.docs.why), got.docs.why);
    check("saved answer fills cover-letter textarea", /Dear Acme Retail/.test(got.docs.cover), got.docs.cover);
    blanks("AI-only operational-improvement textarea stays blank on normal pass", got.docs.project);
    blanks("AI-only additional-info textarea stays blank on normal pass", got.docs.extra);
    blanks("AI-only McCain history textarea stays blank on normal pass", got.docs.mccain);

    /* ---------- edge cases ---------- */
    eq("readonly input unchanged", got.edge.readonly, "read only");
    eq("disabled input unchanged", got.edge.disabled, "disabled");
    eq("hidden input unchanged", got.edge.hidden, "hidden");
    blanks("honeypot untouched", got.edge.honeypot);
    eq("colour input untouched", got.edge.color, "#123456");
    eq("range input untouched", got.edge.range, "30");
    blanks("unlabelled mystery text field stays blank", got.edge.mystery);
    blanks("custom combobox untouched", got.edge.combo);
    blanks("contenteditable untouched", got.edge.contenteditable);

    await verifyFillAfterReopen();
    await verifyRepeatedBlocksAfterRefill();

    /* ---------- category gating: Links off ---------- */
    await openPage(
      "chrome-extension://" + extId + "/popup.html",
      "location.protocol==='chrome-extension:' && document.readyState==='complete' && !!chrome.storage",
      "popup page (category pass)"
    );
    await evaluate(`new Promise(r => chrome.storage.local.set({ fillCategories: ${JSON.stringify({
      personal: true, location: true, links: false, education: true,
      experience: true, workauth: true, eeo: true,
    })} }, r))`);
    await openPage(BASE, "document.readyState==='complete' && !!document.getElementById('linkedin_profile')", "test form reload");
    await clickFill();

    const gated = await evaluate(`(() => {
      const v = (id) => (document.getElementById(id) || {}).value || "";
      return {
        first: v("first_name"), employer: v("employer_now"),
        linkedin: v("linkedin_profile"), github: v("github_page"),
        portfolio: v("portfolio_site"), website: v("website_personal"),
        why: v("why_us"), over18: (document.getElementById("over18") || {}).value || "",
      };
    })()`);
    eq("category pass still fills personal", gated.first, "Sample");
    eq("category pass still fills experience", gated.employer, workHistory[0].company);
    blanks("Links category off: LinkedIn", gated.linkedin);
    blanks("Links category off: GitHub", gated.github);
    blanks("Links category off: portfolio", gated.portfolio);
    blanks("Links category off: website", gated.website);
    check("saved answers ignore category switches", /Acme Retail is investing/.test(gated.why), gated.why);
    eq("saved answer still fills over-18", gated.over18, "Yes");

    /* ---------- least-privilege permissions ----------
       The extension does NOT declare the "tabs" or "webNavigation" permissions.
       The popup still needs to read the active tab's URL and title, which the
       host permissions already grant. Guard that so the permissions cannot be
       re-added or broken unnoticed. */
    await openPage(
      "chrome-extension://" + extId + "/popup.html",
      "location.protocol==='chrome-extension:' && document.readyState==='complete' && !!chrome.storage",
      "popup page (permission check)"
    );
    await sleep(400);
    // Open a real http tab so the check has a non-extension page to read.
    const permTab = await jget("/json/new?" + encodeURIComponent(BASE), { method: "PUT" });
    // Poll: the new tab needs to finish navigating before its URL is exposed.
    const permState = await waitFor(async () => {
      const st = await evaluate(`(async () => {
        const m = await chrome.runtime.getManifest();
        const tabs = await chrome.tabs.query({});
        const http = tabs.find((t) => /^https?:\\/\\//.test(t.url || ""));
        return {
          permissions: m.permissions || [],
          hasTabs: (m.permissions || []).includes("tabs"),
          hasWebNav: (m.permissions || []).includes("webNavigation"),
          url: http ? http.url : "",
          title: http ? http.title : "",
          tabCount: tabs.length,
        };
      })()`);
      return st && /^https?:\/\//.test(st.url) ? st : null;
    }, 10000, "http tab visible to the extension").catch((e) => ({ error: String(e.message || e) }));
    check("manifest does not request the tabs permission", !permState.hasTabs, permState.permissions);
    check("manifest does not request the webNavigation permission", !permState.hasWebNav, permState.permissions);
    check(
      "host permissions still expose the tab URL and title",
      /^https?:\/\//.test(permState.url) && !!permState.title,
      permState
    );
    if (permTab && permTab.id) await jget("/json/close/" + permTab.id).catch(() => {});

    const fail = checks.filter((x) => !x).length;
    console.log("\n" + (fail ? fail + " FAILED of " + checks.length : "ALL FORM CHECKS PASSED (" + checks.length + ")"));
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
