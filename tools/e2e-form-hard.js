/* Hard-mode end-to-end check for tools/test-form-hard.html (v5).
 *
 * The page keeps the same questions as tools/test-form.html but deliberately
 * changes the layout and markup: a two-column portal, mixed label techniques
 * (wrapping labels, aria-label, aria-labelledby, preceding text, table cells),
 * shuffled sections, and out-of-order employer/education blocks. This suite
 * proves the deterministic matcher and history planner still fill the same
 * facts, and that the traps still stay blank.
 *
 * AI answers are deliberately not called here (they need a live, rate-limited
 * model); the normal pass must leave AI-only textareas blank.
 *
 * Run: node tools/e2e-form-hard.js
 */
const fs = require("fs");
const path = require("path");
const os = require("os");
const http = require("http");
const { spawn } = require("child_process");

const root = path.join(__dirname, "..");
const ext = process.env.OF_EXT ? path.resolve(process.env.OF_EXT) : path.join(root, "extension");
const PORT = 8990 + Math.floor(Math.random() * 100);
const BASE = "http://127.0.0.1:" + PORT + "/";
const profileDir = path.join(os.tmpdir(), "of-form-hard-e2e-" + Date.now());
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
    const html = fs.readFileSync(path.join(__dirname, "test-form-hard.html"));
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
    res.end(html);
  });
  await new Promise((r) => server.listen(PORT, "127.0.0.1", r));

  const chrome = process.env.CHROME || findChromium();
  const port = 9623 + Math.floor(Math.random() * 200);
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

    await openPage(BASE, "document.readyState==='complete' && !!document.getElementById('v5_p3_company')", "hard test form load");
    await clickFill();

    const got = await evaluate(`(() => {
      const v = (id) => (document.getElementById(id) || {}).value || "";
      const s = (id) => {
        const el = document.getElementById(id);
        if (!el || el.selectedIndex < 0) return "";
        const t = el.options[el.selectedIndex].textContent.trim();
        return /^select/i.test(t) ? "" : t;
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
          first: v("v5_first"), last: v("v5_last"), full: v("v5_full"),
          preferred: v("v5_preferred"), email: v("v5_email"),
          phone: v("v5_phone"), mobile: v("v5_mobile"), phoneCode: v("v5_code"),
          dob: v("v5_dob"), city: v("v5_city"), nationality: s("v5_nationality"),
          headline: v("v5_headline"),
        },
        address: {
          street: v("v5_street"), line2: v("v5_addr2"), city: v("v5_city_addr"),
          state: v("v5_state_text"), stateSelect: s("v5_state_select"), zip: v("v5_zip"),
          country: s("v5_country"), line3: v("v5_addr3"),
        },
        links: {
          linkedin: v("v5_linkedin"), github: v("v5_github"),
          portfolio: v("v5_portfolio"), website: v("v5_website"),
          twitter: v("v5_twitter"),
        },
        edu: {
          school: v("v5_school"), degree: s("v5_degree"), major: v("v5_major"),
          year: v("v5_grad_year"), month: v("v5_grad_month"), gpa: v("v5_gpa"),
          board: v("v5_board"),
        },
        edu2: { school: v("v5_e2_school"), degree: s("v5_e2_degree"), major: v("v5_e2_major"), from: v("v5_e2_from"), to: v("v5_e2_to"), gpa: v("v5_e2_gpa") },
        edu3: { school: v("v5_e3_school"), degree: s("v5_e3_degree"), major: v("v5_e3_major") },
        edu1: { school: v("v5_e1_school"), degree: s("v5_e1_degree"), major: v("v5_e1_major"), from: v("v5_e1_from"), to: v("v5_e1_to"), gpa: v("v5_e1_gpa") },
        current: {
          company: v("v5_employer"), title: v("v5_title"), since: v("v5_since"),
          years: v("v5_years"), location: v("v5_work_loc"),
          skills: v("v5_skills"), notice: s("v5_notice"),
          expected: v("v5_expected_ctc"), ctc: v("v5_current_ctc"), employed: box("v5_employed"),
        },
        p3: { company: v("v5_p3_company"), title: v("v5_p3_title"), from: v("v5_p3_from"), to: v("v5_p3_to"), summary: v("v5_p3_summary"), ctc: v("v5_p3_ctc"), manager: v("v5_p3_manager"), type: s("v5_p3_type"), location: v("v5_p3_location"), reason: s("v5_p3_reason") },
        p2: { company: v("v5_p2_company"), title: v("v5_p2_title"), from: v("v5_p2_from"), to: v("v5_p2_to"), summary: v("v5_p2_summary"), ctc: v("v5_p2_ctc"), manager: v("v5_p2_manager"), type: s("v5_p2_type"), location: v("v5_p2_location"), reason: s("v5_p2_reason") },
        p1: { company: v("v5_p1_company"), title: v("v5_p1_title"), from: v("v5_p1_from"), to: v("v5_p1_to"), summary: v("v5_p1_summary"), ctc: v("v5_p1_ctc"), manager: v("v5_p1_manager"), type: s("v5_p1_type"), location: v("v5_p1_location"), reason: s("v5_p1_reason"), current: box("v5_p1_current") },
        p4: { company: v("v5_p4_company"), title: v("v5_p4_title"), from: v("v5_p4_from"), to: v("v5_p4_to"), summary: v("v5_p4_summary") },
        employerCount: s("v5_employer_count"), overview: v("v5_history_overview"),
        auth: {
          india: chk("v5_auth_india"), us: chk("v5_auth_us"), canada: chk("v5_auth_canada"),
          uk: s("v5_auth_uk"), au: s("v5_auth_au"),
          singapore: chk("v5_sponsor_sg"), usSponsor: chk("v5_sponsor_us"),
          genericSponsor: s("v5_sponsor_generic"), genericAuth: s("v5_auth_generic"),
        },
        eeo: {
          gender: s("v5_gender"), ethnicity: s("v5_ethnicity"),
          veteran: chk("v5_veteran"), veteranSelect: s("v5_veteran_select"),
          disability: chk("v5_disability"), disabilitySelect: s("v5_disability_select"),
          genderRadio: chk("v5_gender_radio"), pronouns: v("v5_pronouns"),
        },
        logistics: {
          relocate: s("v5_relocate"), hear: s("v5_hear"), join: v("v5_join"),
          notice2: s("v5_notice2"), refName: v("v5_ref_name"), refPhone: v("v5_ref_phone"),
          refEmail: v("v5_ref_email"), refCompany: v("v5_ref_company"),
          over18: s("v5_over18"), travel: s("v5_travel"),
          consentTerms: box("v5_consent_terms"), consentTruth: box("v5_consent_truth"),
        },
        docs: {
          resume: file("v5_resume"), why: v("v5_why"), cover: v("v5_cover"),
          project: v("v5_project"), extra: v("v5_extra"), mccain: v("v5_mccain"),
        },
        edge: {
          readonly: v("v5_readonly"), disabled: v("v5_disabled"), hidden: v("v5_hidden"),
          honeypot: v("v5_honeypot"), color: v("v5_color"), range: v("v5_range"),
          mystery: v("v5_mystery"), combo: v("v5_combo"),
          contenteditable: ((document.getElementById("v5_contenteditable") || {}).textContent || "").trim(),
        },
      };
    })()`);

    /* ---------- identity & contact (mixed label markup) ---------- */
    eq("wrapping-label first name", got.identity.first, "Sample");
    eq("wrapping-label last name", got.identity.last, "Tester");
    eq("aria-labelledby full legal name", got.identity.full, "Sample Tester");
    eq("preferred name", got.identity.preferred, "Sam");
    eq("email", got.identity.email, "sample.tester@example.com");
    check("phone includes country code", /^\+971\s+5550212345$/.test(got.identity.phone), got.identity.phone);
    eq("mobile national number", got.identity.mobile, "5550212345");
    eq("phone country-code select", got.identity.phoneCode, "+971");
    eq("date of birth normalized to date input", got.identity.dob, "1980-06-15");
    eq("current city", got.identity.city, "Sample Nagar");
    eq("nationality select", got.identity.nationality, "India");
    blanks("LinkedIn headline (not in profile) stays blank", got.identity.headline);

    /* ---------- address (relocated to the rail) ---------- */
    eq("street address", got.address.street, "12 Golf Course Road");
    eq("address line 2", got.address.line2, "Tower B, Apt 504");
    eq("city (address block)", got.address.city, "Sample Nagar");
    eq("state text field", got.address.state, "Haryana");
    eq("state select", got.address.stateSelect, "Haryana");
    eq("postal code", got.address.zip, "122002");
    eq("country select", got.address.country, "India");
    blanks("address line 3 stays blank", got.address.line3);

    /* ---------- links (relocated, different label sources) ---------- */
    eq("LinkedIn URL", got.links.linkedin, profile.linkedin);
    eq("aria-label GitHub URL", got.links.github, profile.github);
    eq("portfolio URL", got.links.portfolio, profile.portfolio);
    eq("preceding-text website", got.links.website, profile.website);
    blanks("Twitter/X (not in profile) stays blank", got.links.twitter);

    /* ---------- education summary (table layout) ---------- */
    check("table-cell highest school", /Sample Institute/.test(got.edu.school), got.edu.school);
    eq("highest degree select", got.edu.degree, "Master's Degree");
    eq("major", got.edu.major, "Industrial Engineering/Operations");
    eq("graduation year", got.edu.year, "2003");
    eq("graduation month", got.edu.month, "May");
    eq("GPA", got.edu.gpa, "3.8/4.0");
    blanks("education board (not in profile) stays blank", got.edu.board);

    /* ---------- education history: block order 2, 3, 1 ---------- */
    eq("education 2 (first block) school", got.edu2.school, "Sample University");
    eq("education 2 degree", got.edu2.degree, "Bachelor's Degree");
    eq("education 2 major", got.edu2.major, "Mechanical Engineering");
    check("education 2 years", got.edu2.from === "1994" && got.edu2.to === "1998", got.edu2);
    blanks("education 2 GPA (resume has no GPA) stays blank", got.edu2.gpa);
    blanks("qualification 3 has no stored row (school)", got.edu3.school);
    blanks("qualification 3 has no stored row (degree)", got.edu3.degree);
    blanks("qualification 3 has no stored row (major)", got.edu3.major);
    check("education 1 (last block) school", /Sample Institute/.test(got.edu1.school), got.edu1.school);
    eq("education 1 degree", got.edu1.degree, "Master's Degree");
    eq("education 1 major", got.edu1.major, "Industrial Engineering/Operations");
    check("education 1 years", got.edu1.from === "2000" && got.edu1.to === "2003", got.edu1);
    eq("education 1 GPA", got.edu1.gpa, "3.8/4.0");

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

    /* ---------- previous employers: block order 3, 2, 1, 4 ---------- */
    eq("previous 3 (first block) company", got.p3.company, "Dyson (India)");
    check("previous 3 title", /Head of Supply Chain/.test(got.p3.title), got.p3.title);
    check("previous 3 dates", got.p3.from === "2017-08" && got.p3.to === "2021-12", got.p3);
    check("previous 3 contributions", /warehousing/i.test(got.p3.summary), got.p3.summary);
    blanks("previous 3 CTC never invented", got.p3.ctc);
    blanks("previous 3 manager never invented", got.p3.manager);
    blanks("previous 3 employment type never invented", got.p3.type);
    blanks("previous 3 work location never invented", got.p3.location);
    blanks("previous 3 reason for leaving never invented", got.p3.reason);

    eq("employer 2 (second block) company", got.p2.company, "Welspun Global Brands (Home Textiles)");
    check("employer 2 title", /Vice President/.test(got.p2.title), got.p2.title);
    check("employer 2 dates", got.p2.from === "2021-12" && got.p2.to === "2023-01", got.p2);
    check("employer 2 contributions", /control tower|SCM organization/i.test(got.p2.summary), got.p2.summary);
    blanks("employer 2 CTC never invented", got.p2.ctc);
    blanks("employer 2 manager never invented", got.p2.manager);
    blanks("employer 2 type never invented", got.p2.type);
    blanks("employer 2 location never invented", got.p2.location);
    blanks("employer 2 reason never invented", got.p2.reason);

    eq("previous 1 (third block) company", got.p1.company, "McCain Foods");
    check("previous 1 title", /SCM Projects/.test(got.p1.title), got.p1.title);
    check("previous 1 dates (glued date normalized)", got.p1.from === "2023-02" && got.p1.to === "2025-12", got.p1);
    check("previous 1 contributions", /ASRS/.test(got.p1.summary), got.p1.summary);
    blanks("previous 1 CTC never invented", got.p1.ctc);
    blanks("previous 1 manager never invented", got.p1.manager);
    blanks("previous 1 employment type never invented", got.p1.type);
    blanks("previous 1 work location never invented", got.p1.location);
    blanks("previous 1 reason for leaving never invented", got.p1.reason);
    check("previous 1 current-role checkbox untouched", got.p1.current === false, got.p1.current);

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

    /* ---------- second fill keeps repeated-block values ---------- */
    await fillAgain();
    const again = await evaluate(`(() => {
      const v = (id) => (document.getElementById(id) || {}).value || "";
      const s = (id) => {
        const el = document.getElementById(id);
        if (!el || el.selectedIndex < 0) return "";
        const t = el.options[el.selectedIndex].textContent.trim();
        return /^select/i.test(t) ? "" : t;
      };
      return {
        e1: { school: v("v5_e1_school"), degree: s("v5_e1_degree"), gpa: v("v5_e1_gpa") },
        e2: { school: v("v5_e2_school"), degree: s("v5_e2_degree"), gpa: v("v5_e2_gpa") },
        p1: { company: v("v5_p1_company"), title: v("v5_p1_title") },
        p3: { company: v("v5_p3_company"), title: v("v5_p3_title") },
        p4: { company: v("v5_p4_company") },
      };
    })()`);
    eq("second fill keeps education 1 (last block) school", again.e1.school, "Sample Institute Mumbai (now Sample Institute Advanced)");
    eq("second fill keeps education 1 degree", again.e1.degree, "Master's Degree");
    eq("second fill keeps education 2 (first block) school", again.e2.school, "Sample University");
    eq("second fill keeps education 2 degree", again.e2.degree, "Bachelor's Degree");
    blanks("second fill keeps education 2 GPA blank", again.e2.gpa);
    eq("second fill keeps previous 1 company", again.p1.company, "McCain Foods");
    eq("second fill keeps previous 3 company", again.p3.company, "Dyson (India)");
    blanks("second fill keeps previous 4 blank", again.p4.company);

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
    await openPage(BASE, "document.readyState==='complete' && !!document.getElementById('v5_linkedin')", "hard test form reload");
    await clickFill();

    const gated = await evaluate(`(() => {
      const v = (id) => (document.getElementById(id) || {}).value || "";
      return {
        first: v("v5_first"), employer: v("v5_employer"),
        linkedin: v("v5_linkedin"), github: v("v5_github"),
        portfolio: v("v5_portfolio"), website: v("v5_website"),
        why: v("v5_why"), over18: (document.getElementById("v5_over18") || {}).value || "",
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

    const fail = checks.filter((x) => !x).length;
    console.log("\n" + (fail ? fail + " FAILED of " + checks.length : "ALL HARD FORM CHECKS PASSED (" + checks.length + ")"));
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
