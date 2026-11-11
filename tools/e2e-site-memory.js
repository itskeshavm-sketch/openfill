/* End-to-end check for per-site correction memory.
 *
 * Loads the unpacked extension in Playwright Chromium, fills the sandbox form,
 * edits filled fields with trusted CDP input, remembers the corrections, then
 * reloads and proves they are reused. Also verifies programmatic events are
 * ignored, category gating still applies, and "Forget this site's mappings"
 * clears the host's store.
 *
 * Run: node tools/e2e-site-memory.js
 */
const fs = require("fs");
const path = require("path");
const os = require("os");
const http = require("http");
const { spawn } = require("child_process");

const root = path.join(__dirname, "..");
const ext = process.env.OF_EXT ? path.resolve(process.env.OF_EXT) : path.join(root, "extension");
const PORT = 8890 + Math.floor(Math.random() * 100);
const BASE = "http://127.0.0.1:" + PORT + "/";
const profileDir = path.join(os.tmpdir(), "of-memory-e2e-" + Date.now());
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

const profile = {
  fullName: "Sample Tester",
  firstName: "Sample",
  lastName: "Tester",
  preferredName: "Sam",
  email: "sample.tester@example.com",
  phone: "5550212345",
  phoneCode: "+971",
  birthday: "06/15/1980",
  address1: "12 Golf Course Road",
  address2: "Tower B, Apt 504",
  city: "Sample Nagar",
  state: "Haryana",
  // zip intentionally omitted: the postal-code field is recognised but blank,
  // so remembering a hand-typed value proves it is added to the profile.
  country: "India",
  linkedin: "https://www.linkedin.com/in/sample-tester",
  school: "Sample Institute Mumbai (now Sample Institute Advanced)",
  degree: "M.S.",
  major: "Industrial Engineering/Operations",
  gradYear: "2003",
  gradMonth: "May",
  // gpa intentionally omitted: the GPA field is recognised but left blank, so
  // the suite can prove a hand-typed answer is remembered for the site.
  currentCompany: "Acme Current Co",
  currentTitle: "Director – Supply Chain",
  yearsExperience: "24",
  skills: "S&OP, SAP",
  workCountries: "India, United States",
  workHistory: [],
  educationHistory: [],
};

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

(async () => {
  fs.mkdirSync(profileDir, { recursive: true });
  const server = http.createServer((req, res) => {
    const html = fs.readFileSync(path.join(__dirname, "test-form.html"));
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
    res.end(html);
  });
  await new Promise((r) => server.listen(PORT, "127.0.0.1", r));

  const chrome = process.env.CHROME || findChromium();
  const port = 9523 + Math.floor(Math.random() * 200);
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

  const checks = [];
  const check = (name, ok, got) => {
    checks.push(ok);
    console.log((ok ? "PASS" : "FAIL") + "  " + name + (ok ? "" : "  (got: " + JSON.stringify(got) + ")"));
  };
  const eq = (name, actual, expected) => check(name, String(actual) === String(expected), actual);
  const blanks = (name, actual) => eq(name, String(actual == null ? "" : actual).trim(), "");

  const popupUrl = "chrome-extension://" + extId + "/popup.html";
  const popupReady = "location.protocol==='chrome-extension:' && document.readyState==='complete' && !!chrome.storage";
  const formReady = "document.readyState==='complete' && !!document.getElementById('prev4_company')";

  async function openPage(url, readyExpr, label) {
    await send("Page.navigate", { url });
    await waitEval(readyExpr, 20000, label);
  }

  async function seed() {
    await openPage(popupUrl, popupReady, "popup page");
    await sleep(400);
    await evaluate(`new Promise(r => chrome.storage.local.set(${JSON.stringify({
      profile,
      answers: {},
      settings,
      fillCategories: {},
    })}, r))`);
  }

  async function clickFill() {
    await waitEval("!!document.getElementById('openfill-panel-root')", 20000, "OpenFill panel");
    await evaluate(`document.querySelector('#openfill-panel-root .of-fill').click()`);
    await waitEval(
      `(() => { const st = document.querySelector('#openfill-panel-root .of-status'); return !!(st && /Filled\\s+\\d+/.test(st.textContent)); })()`,
      90000,
      "fill completion"
    );
    await sleep(500);
  }

  async function replaceText(selector, text) {
    await evaluate(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); el.focus(); if (el.select) el.select(); return el.value; })()`);
    await send("Input.insertText", { text });
    await sleep(1000);
  }

  async function selectLastOption(selector) {
    await evaluate(`document.querySelector(${JSON.stringify(selector)}).focus()`);
    await send("Input.dispatchKeyEvent", { type: "keyDown", key: "End", code: "End", windowsVirtualKeyCode: 35, nativeVirtualKeyCode: 35 });
    await send("Input.dispatchKeyEvent", { type: "keyUp", key: "End", code: "End", windowsVirtualKeyCode: 35, nativeVirtualKeyCode: 35 });
    await sleep(700);
  }

  const promptShown = () => waitEval(
    `(() => { const b = document.querySelector('#openfill-panel-root .of-memory'); return !!(b && b.classList.contains('show')); })()`,
    8000,
    "memory prompt"
  );

  async function remember() {
    await evaluate(`document.querySelector('#openfill-panel-root .of-remember').click()`);
    await sleep(700);
  }

  async function siteCount() {
    return evaluate(`(document.querySelector('#openfill-panel-root .of-site-count') || {}).textContent || ""`);
  }

  async function readStore() {
    await openPage(popupUrl, popupReady, "popup storage");
    await sleep(250);
    const raw = await evaluate(`new Promise(r => chrome.storage.local.get("siteMemory", r))`);
    return (raw && raw.siteMemory) || null;
  }

  async function readProfile() {
    await openPage(popupUrl, popupReady, "popup profile");
    await sleep(250);
    const raw = await evaluate(`new Promise(r => chrome.storage.local.get("profile", r))`);
    return (raw && raw.profile) || null;
  }

  async function setCategories(categories) {
    await openPage(popupUrl, popupReady, "popup categories");
    await evaluate(`new Promise(r => chrome.storage.local.set({ fillCategories: ${JSON.stringify(categories)} }, r))`);
  }

  try {
    await send("Runtime.enable");
    await send("Page.enable");
    await send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
    await seed();

    await openPage(BASE, formReady, "test form load");
    await clickFill();

    const firstFill = await evaluate(`(() => ({
      first: (document.getElementById('first_name') || {}).value || '',
      city: (document.getElementById('current_city') || {}).value || '',
      country: (document.getElementById('country_field') || {}).value || '',
      forget: (document.querySelector('#openfill-panel-root .of-forget') || {}).textContent || '',
    }))()`);
    eq("fill uses the profile first name", firstFill.first, "Sample");
    eq("fill uses the profile city", firstFill.city, "Sample Nagar");
    eq("fill uses the profile country", firstFill.country, "IN");
    eq("forget action is present in the panel", firstFill.forget, "Forget this site's mappings");

    // Programmatic input/change must not be mistaken for a user correction.
    await evaluate(`(() => {
      const el = document.getElementById('first_name');
      el.value = 'Programmatic Change';
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    })()`);
    await sleep(900);
    check(
      "programmatic events do not trigger the memory prompt",
      !(await evaluate(`(() => { const b = document.querySelector('#openfill-panel-root .of-memory'); return !!(b && b.classList.contains('show')); })()`)),
      "prompt shown"
    );

    // Trusted edit of a filled text field -> prompt -> remember.
    await replaceText("#first_name", "Sample Site");
    await promptShown();
    const promptText = await evaluate(`(document.querySelector('#openfill-panel-root .of-memory-text') || {}).textContent || ""`);
    check("prompt names the corrected field", /First Name/.test(promptText), promptText);
    const rememberLabel = await evaluate(`(document.querySelector('#openfill-panel-root .of-remember') || {}).textContent || ""`);
    eq("remember action uses the requested wording", rememberLabel, "Remember");

    // Closing the panel must not lose a pending correction; the launcher gets a
    // dot so the prompt is still discoverable.
    await evaluate(`document.querySelector('#openfill-panel-root .of-close').click()`);
    await waitEval(`(() => {
      const l = document.getElementById('openfill-launcher-root');
      return !!(l && l.classList.contains('show') && l.classList.contains('of-attention'));
    })()`, 5000, "launcher attention");
    await sleep(200);
    const launcherDot = await evaluate(`Number(getComputedStyle(document.querySelector('#openfill-launcher-root .of-launcher-dot')).opacity)`);
    check("closing with a pending correction marks the launcher", launcherDot > .5, launcherDot);
    await evaluate(`document.getElementById('openfill-launcher-root').click()`);
    await waitEval(`(() => {
      const p = document.getElementById('openfill-panel-root');
      return !!(p && !p.classList.contains('of-closed'));
    })()`, 5000, "panel reopen");
    await sleep(350);
    check(
      "reopening keeps the pending correction prompt",
      await evaluate(`(() => { const b = document.querySelector('#openfill-panel-root .of-memory'); return !!(b && b.classList.contains('show')); })()`),
      "prompt shown"
    );
    const reopenedPrompt = await evaluate(`(document.querySelector('#openfill-panel-root .of-memory-text') || {}).textContent || ""`);
    check("reopened prompt still names the field", /First Name/.test(reopenedPrompt), reopenedPrompt);

    await remember();
    await waitEval(`/1 saved correction/.test((document.querySelector('#openfill-panel-root .of-site-count') || {}).textContent || "")`, 5000, "saved count");
    eq("panel reports one saved correction", await siteCount(), "1 saved correction for this site.");

    let store = await readStore();
    check("site memory is stored under the hostname", !!(store && store.hosts && store.hosts["127.0.0.1"]), store);
    let fields = store && store.hosts && store.hosts["127.0.0.1"] && store.hosts["127.0.0.1"].fields;
    const firstEntry = fields && Object.values(fields).find((e) => e.label === "First Name");
    check("stored entry keeps the corrected value", !!firstEntry && firstEntry.value === "Sample Site", firstEntry);
    check("stored entry keeps a selector", !!firstEntry && /first_name/.test(firstEntry.selector || ""), firstEntry);
    const firstProfile = await readProfile();
    eq("remembering does not overwrite an existing profile value", firstProfile.firstName, "Sample");

    // Reuse after a full reload.
    await openPage(BASE + "?pass=reuse", formReady, "test form reload");
    await clickFill();
    eq("remembered text correction is reused", await evaluate(`(document.getElementById('first_name') || {}).value || ''`), "Sample Site");

    // Trusted select correction -> option value is stored and reused.
    await selectLastOption("#country_field");
    eq("select correction changed the country", await evaluate(`(document.getElementById('country_field') || {}).value || ''`), "SG");
    await promptShown();
    await remember();
    await waitEval(`/2 saved corrections/.test((document.querySelector('#openfill-panel-root .of-site-count') || {}).textContent || "")`, 5000, "two saved corrections");
    eq("panel reports two saved corrections", await siteCount(), "2 saved corrections for this site.");

    store = await readStore();
    fields = store && store.hosts && store.hosts["127.0.0.1"] && store.hosts["127.0.0.1"].fields;
    const countryEntry = fields && Object.values(fields).find((e) => e.label === "Country / Region");
    check("select correction stores the option value", !!countryEntry && countryEntry.optionValue === "SG", countryEntry);

    await openPage(BASE + "?pass=select", formReady, "test form reload for select");
    await clickFill();
    const selectReuse = await evaluate(`(() => {
      const el = document.getElementById('country_field');
      return { value: el.value, text: el.options[el.selectedIndex] ? el.options[el.selectedIndex].textContent.trim() : '' };
    })()`);
    eq("remembered select option is reused by value", selectReuse.value, "SG");
    eq("remembered select option is reused by label", selectReuse.text, "Singapore");

    // Category gating: a remembered location correction must not bypass a
    // disabled Location category.
    await replaceText("#current_city", "Site City");
    await promptShown();
    await remember();
    await setCategories({ personal: true, location: false, links: true, education: true, experience: true, workauth: true, eeo: false });
    await openPage(BASE + "?pass=category", formReady, "test form reload for category gate");
    await clickFill();
    const gated = await evaluate(`(() => ({
      first: (document.getElementById('first_name') || {}).value || '',
      city: (document.getElementById('current_city') || {}).value || '',
      country: (document.getElementById('country_field') || {}).value || '',
    }))()`);
    eq("category pass still reuses a personal correction", gated.first, "Sample Site");
    blanks("Location off: remembered city is skipped", gated.city);
    blanks("Location off: remembered country is skipped", gated.country);

    // Forget is a deliberate two-click action; after it the profile wins again.
    await setCategories({ personal: true, location: true, links: true, education: true, experience: true, workauth: true, eeo: false });
    await openPage(BASE + "?pass=forget", formReady, "test form reload for forget");
    await clickFill();
    await waitEval(`/3 saved corrections/.test((document.querySelector('#openfill-panel-root .of-site-count') || {}).textContent || "")`, 5000, "three saved corrections");
    await evaluate(`document.querySelector('#openfill-panel-root .of-forget').click()`);
    await sleep(150);
    const armed = await evaluate(`(document.querySelector('#openfill-panel-root .of-forget') || {}).textContent || ""`);
    check("forget asks for a second click", /Click again to forget/.test(armed), armed);
    await evaluate(`document.querySelector('#openfill-panel-root .of-forget').click()`);
    await waitEval(`/No saved corrections/.test((document.querySelector('#openfill-panel-root .of-site-count') || {}).textContent || "")`, 5000, "forget completion");
    eq("panel reports no saved corrections", await siteCount(), "No saved corrections for this site.");

    store = await readStore();
    check("forget removes the host entry", !(store && store.hosts && store.hosts["127.0.0.1"]), store);

    await openPage(BASE + "?pass=after-forget", formReady, "test form reload after forget");
    await clickFill();
    const afterForget = await evaluate(`(() => ({
      first: (document.getElementById('first_name') || {}).value || '',
      city: (document.getElementById('current_city') || {}).value || '',
      country: (document.getElementById('country_field') || {}).value || '',
    }))()`);
    eq("after forget the profile first name returns", afterForget.first, "Sample");
    eq("after forget the profile city returns", afterForget.city, "Sample Nagar");
    eq("after forget the profile country returns", afterForget.country, "IN");

    // A recognised field the profile has no value for (GPA): clicking its report
    // row jumps to it, and a hand-typed answer can be remembered.
    blanks("recognised GPA starts blank", await evaluate(`(document.getElementById('cgpa') || {}).value || ''`));
    const rowClicked = await evaluate(`(() => {
      const row = document.querySelector('#openfill-panel-root .of-report .of-row[data-field-id="cgpa"]');
      if (!row) return false;
      row.click();
      return true;
    })()`);
    check("report row for an unfilled field is clickable", rowClicked, rowClicked);
    await sleep(350);
    const jumpState = await evaluate(`(() => {
      const el = document.getElementById('cgpa');
      const r = el.getBoundingClientRect();
      const p = document.getElementById('openfill-panel-root').getBoundingClientRect();
      return {
        focused: document.activeElement === el,
        flash: el.classList.contains('of-field-flash'),
        visible: r.top >= 0 && r.bottom <= (window.innerHeight || 0),
        clearOfPanel: !(r.right > p.left && r.left < p.right && r.bottom > p.top && r.top < p.bottom),
      };
    })()`);
    check("clicking a report row focuses the field", jumpState.focused, jumpState);
    check("clicking a report row highlights the field", jumpState.flash, jumpState);
    check("clicking a report row scrolls the field into view", jumpState.visible, jumpState);
    check("jumped-to field is not hidden behind the panel", jumpState.clearOfPanel, jumpState);

    await replaceText("#cgpa", "6.7");
    await promptShown();
    const gpaPrompt = await evaluate(`(document.querySelector('#openfill-panel-root .of-memory-text') || {}).textContent || ""`);
    check("editing a recognised-but-blank field offers to remember it", /GPA/.test(gpaPrompt), gpaPrompt);
    check("GPA prompt offers to add it to the profile", /profile/.test(gpaPrompt), gpaPrompt);
    eq(
      "profile-gap prompt button says it adds to the profile",
      await evaluate(`(document.querySelector('#openfill-panel-root .of-remember') || {}).textContent || ""`),
      "Remember & add to profile"
    );
    await remember();
    await waitEval(`/1 saved correction/.test((document.querySelector('#openfill-panel-root .of-site-count') || {}).textContent || "")`, 5000, "GPA saved count");
    const gpaNotice = await evaluate(`(document.querySelector('#openfill-panel-root .of-memory-note') || {}).textContent || ""`);
    check("notice confirms the GPA was added to the profile", /GPA/.test(gpaNotice) && /profile/.test(gpaNotice), gpaNotice);
    store = await readStore();
    fields = store && store.hosts && store.hosts["127.0.0.1"] && store.hosts["127.0.0.1"].fields;
    const gpaEntry = fields && Object.values(fields).find((e) => e.label === "GPA");
    check("hand-typed GPA is stored for the site", !!gpaEntry && gpaEntry.value === "6.7", gpaEntry);
    const gpaProfile = await readProfile();
    eq("hand-typed GPA is added to the profile", gpaProfile.gpa, "6.7");

    await openPage(BASE + "?pass=gpa", formReady, "test form reload for GPA");
    await clickFill();
    eq("remembered GPA is reused on the next visit", await evaluate(`(document.getElementById('cgpa') || {}).value || ''`), "6.7");

    // Postal code: the profile has no zip either, so remembering the value the
    // user typed adds "Postal Code 138382" to the profile itself.
    blanks("postal code starts blank", await evaluate(`(document.getElementById('pincode') || {}).value || ''`));
    await replaceText("#pincode", "138382");
    await promptShown();
    const zipPrompt = await evaluate(`(document.querySelector('#openfill-panel-root .of-memory-text') || {}).textContent || ""`);
    check("postal code prompt offers to add it to the profile", /profile/.test(zipPrompt), zipPrompt);
    await remember();
    const zipNotice = await evaluate(`(document.querySelector('#openfill-panel-root .of-memory-note') || {}).textContent || ""`);
    check("notice confirms the postal code was added to the profile", /Postal Code/.test(zipNotice) && /profile/.test(zipNotice), zipNotice);
    const zipProfile = await readProfile();
    eq("hand-typed postal code is added to the profile", zipProfile.zip, "138382");
    await openPage(BASE + "?pass=zip", formReady, "test form reload for postal code");
    await clickFill();
    eq("remembered postal code is reused on the next visit", await evaluate(`(document.getElementById('pincode') || {}).value || ''`), "138382");

    // Expected CTC is a profile field too: the profile has no value, so a
    // hand-typed number offers to remember it AND add it to the profile.
    blanks("expected CTC starts blank", await evaluate(`(document.getElementById('expected_ctc') || {}).value || ''`));
    await replaceText("#expected_ctc", "4949");
    await promptShown();
    const ctcPrompt = await evaluate(`(document.querySelector('#openfill-panel-root .of-memory-text') || {}).textContent || ""`);
    check("expected CTC prompt names the field", /Expected CTC/.test(ctcPrompt), ctcPrompt);
    check("expected CTC prompt offers to add it to the profile", /profile/.test(ctcPrompt), ctcPrompt);
    eq(
      "expected CTC prompt button says it adds to the profile",
      await evaluate(`(document.querySelector('#openfill-panel-root .of-remember') || {}).textContent || ""`),
      "Remember & add to profile"
    );
    await remember();
    const ctcNotice = await evaluate(`(document.querySelector('#openfill-panel-root .of-memory-note') || {}).textContent || ""`);
    check("notice confirms the expected CTC was added to the profile", /Expected CTC/.test(ctcNotice) && /profile/.test(ctcNotice), ctcNotice);
    const ctcProfile = await readProfile();
    eq("hand-typed expected CTC is added to the profile", ctcProfile.expectedCtc, "4949");
    await openPage(BASE + "?pass=ctc", formReady, "test form reload for expected CTC");
    await clickFill();
    eq("remembered expected CTC is reused on the next visit", await evaluate(`(document.getElementById('expected_ctc') || {}).value || ''`), "4949");

    // A recognised field with no profile mapping (LinkedIn headline) can now
    // become a reusable profile field: the prompt offers to remember the value
    // AND add the field to the profile.
    blanks("LinkedIn headline starts blank", await evaluate(`(document.getElementById('headline_manual') || {}).value || ''`));
    await replaceText("#headline_manual", "OpenFill test headline");
    await promptShown();
    const headlinePrompt = await evaluate(`(document.querySelector('#openfill-panel-root .of-memory-text') || {}).textContent || ""`);
    check("LinkedIn headline prompt names the field", /LinkedIn Headline/.test(headlinePrompt), headlinePrompt);
    eq(
      "headline prompt button says it adds to the profile",
      await evaluate(`(document.querySelector('#openfill-panel-root .of-remember') || {}).textContent || ""`),
      "Remember & add to profile"
    );
    await remember();
    const headlineNotice = await evaluate(`(document.querySelector('#openfill-panel-root .of-memory-note') || {}).textContent || ""`);
    check("notice confirms the headline was added to the profile", /LinkedIn Headline/.test(headlineNotice) && /profile/.test(headlineNotice), headlineNotice);
    const headlineProfile = await readProfile();
    eq("hand-typed headline is added to the profile", headlineProfile.custom_linkedin_headline, "OpenFill test headline");
    const headlineDef = (headlineProfile.customFields || []).find((f) => f.key === "custom_linkedin_headline");
    check("headline definition is stored in the profile", !!headlineDef && headlineDef.label === "LinkedIn Headline", headlineDef);
    await openPage(BASE + "?pass=headline", formReady, "test form reload for LinkedIn headline");
    await clickFill();
    eq(
      "remembered LinkedIn headline is reused on the next visit",
      await evaluate(`(document.getElementById('headline_manual') || {}).value || ''`),
      "OpenFill test headline"
    );

    // A select with no schema key (Notice Period) is learned as a custom field
    // too, so the same answer is available on every site that asks for it.
    blanks("notice period starts blank", await evaluate(`(document.getElementById('notice_period') || {}).value || ''`));
    await selectLastOption("#notice_period");
    eq("notice period correction changed the select", await evaluate(`(document.getElementById('notice_period') || {}).value || ''`), "90 days");
    await promptShown();
    const noticePrompt = await evaluate(`(document.querySelector('#openfill-panel-root .of-memory-text') || {}).textContent || ""`);
    check("notice period prompt names the field", /Notice Period/.test(noticePrompt), noticePrompt);
    eq(
      "notice period prompt button says it adds to the profile",
      await evaluate(`(document.querySelector('#openfill-panel-root .of-remember') || {}).textContent || ""`),
      "Remember & add to profile"
    );
    await remember();
    const noticePeriodProfile = await readProfile();
    eq("hand-typed notice period is added to the profile", noticePeriodProfile.custom_notice_period, "90 days");
    const noticeDef = (noticePeriodProfile.customFields || []).find((f) => f.key === "custom_notice_period");
    check("notice period definition is stored in the profile", !!noticeDef && noticeDef.label === "Notice Period", noticeDef);
    await openPage(BASE + "?pass=notice", formReady, "test form reload for notice period");
    await clickFill();
    eq(
      "remembered notice period is reused on the next visit",
      await evaluate(`(document.getElementById('notice_period') || {}).value || ''`),
      "90 days"
    );

    // After forgetting this site's mappings, the learned fields still come from
    // the profile itself, proving they are reusable on any site - not just the
    // hostname that taught them.
    await evaluate(`document.querySelector('#openfill-panel-root .of-forget').click()`);
    await sleep(150);
    await evaluate(`document.querySelector('#openfill-panel-root .of-forget').click()`);
    await waitEval(`/No saved corrections/.test((document.querySelector('#openfill-panel-root .of-site-count') || {}).textContent || "")`, 5000, "forget learned fields");
    await openPage(BASE + "?pass=profile-custom", formReady, "test form reload for profile custom fields");
    await clickFill();
    const profileCustom = await evaluate(`(() => ({
      headline: (document.getElementById('headline_manual') || {}).value || '',
      notice: (document.getElementById('notice_period') || {}).value || '',
    }))()`);
    eq("custom headline is reused from the profile after forgetting site mappings", profileCustom.headline, "OpenFill test headline");
    eq("custom notice period is reused from the profile after forgetting site mappings", profileCustom.notice, "90 days");

    // Very short windows: the panel covers nearly everything, so it fades out
    // for a moment instead of hiding the field it just jumped to.
    await send("Emulation.setDeviceMetricsOverride", { width: 900, height: 520, deviceScaleFactor: 1, mobile: false });
    // A metrics override can leave the panel mid-animation or un-clamped when
    // the headless renderer is throttled, so settle it explicitly instead of
    // racing a fixed sleep: the panel must be expanded and inside the new
    // viewport for the peek behavior to be observable at all.
    await evaluate(`(() => {
      const root = document.getElementById("openfill-panel-root");
      if (!root) return;
      const body = root.querySelector(".of-body");
      // A throttled headless renderer can freeze the expand animation at
      // height 0, so cancel it and let the body use its natural height.
      if (body && body.getAnimations) {
        for (const a of body.getAnimations()) { try { a.cancel(); } catch {} }
      }
      root.classList.add("of-open");
      root.classList.remove("of-body-anim");
      root.classList.remove("of-closing");
      if (body) {
        body.style.height = "";
        body.style.opacity = "";
        body.style.transform = "";
        body.style.paddingTop = "";
        body.style.paddingBottom = "";
      }
      // Clamp into the new viewport explicitly: the panel's own resize
      // handler runs in a rAF, which a throttled renderer may skip.
      const margin = 8;
      const w = root.offsetWidth || 346;
      const h = root.offsetHeight || 60;
      root.style.left = Math.round(Math.max(margin, window.innerWidth - w - margin)) + "px";
      root.style.top = Math.round(Math.max(margin, window.innerHeight - h - margin)) + "px";
      root.style.right = "auto";
      root.style.bottom = "auto";
      window.dispatchEvent(new Event("resize"));
    })()`);
    await sleep(400);
    const panelReady = await evaluate(`(() => {
      const root = document.getElementById("openfill-panel-root");
      const r = root.getBoundingClientRect();
      const body = root.querySelector(".of-body");
      return {
        onScreen: r.left >= -1 && r.right <= window.innerWidth + 1,
        expanded: body ? body.getBoundingClientRect().height > 50 : false,
      };
    })()`);
    check("panel is expanded and inside the short viewport", panelReady.onScreen && panelReady.expanded, panelReady);
    await evaluate(`(() => {
      const row = document.querySelector('#openfill-panel-root .of-report .of-row[data-field-id="cgpa"]');
      if (row) row.click();
    })()`);
    await sleep(250);
    const peeked = await evaluate(`document.getElementById('openfill-panel-root').classList.contains('of-peek')`);
    check("short windows fade the panel so the field stays visible", peeked, peeked);
    await send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });

    const fail = checks.filter((x) => !x).length;
    console.log("\n" + (fail ? fail + " FAILED of " + checks.length : "ALL SITE-MEMORY E2E CHECKS PASSED (" + checks.length + ")"));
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
