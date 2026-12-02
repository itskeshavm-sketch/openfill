/* Headless Chrome end-to-end check for the Options page:
 * - provider defaults (Mercury) + Cline and Groq switches keep every key
 * - live model list and Test AI models
 * - multi-file resume import: repair → dedupe → local parse → AI mapping
 * - Save profile persists the FULL master text
 * Run: node tools/e2e-options.js
 */
const fs = require("fs");
const path = require("path");
const os = require("os");
const { spawn } = require("child_process");

const root = path.join(__dirname, "..");
const ext = path.join(root, "extension");
// secrets.js is gitignored and optional; when present it also tells this test
// which pre-wired keys were retired so the rotation path can be exercised.
require(path.join(ext, "src/secrets.js"));
const SECRETS = globalThis.__OF_SECRETS || {};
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
const chrome = process.env.CHROME || findChromium();
const port = 9223 + Math.floor(Math.random() * 200);
const profile = path.join(os.tmpdir(), "of-e2e-" + Date.now());
const BASE = "http://127.0.0.1:" + port;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function jget(p, opts) {
  const r = await fetch(BASE + p, opts);
  return r.json();
}
async function waitFor(fn, ms, label) {
  const end = Date.now() + ms;
  let last;
  while (Date.now() < end) {
    try {
      last = await fn();
      if (last) return last;
    } catch (e) { last = e; }
    await sleep(250);
  }
  throw new Error("timeout: " + label + " (last=" + JSON.stringify(last) + ")");
}

(async () => {
  fs.mkdirSync(profile, { recursive: true });
  const proc = spawn(chrome, [
    ...(process.env.OF_HEADED ? [] : ["--headless=new"]),
    "--remote-debugging-port=" + port,
    "--user-data-dir=" + profile,
    "--disable-extensions-except=" + ext,
    "--load-extension=" + ext,
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-gpu",
    "--disable-background-timer-throttling",
    "--disable-renderer-backgrounding",
    "--disable-backgrounding-occluded-windows",
    ...(process.env.OF_HEADED ? ["--window-size=800,700", "--window-position=-2000,-2000"] : []),
    "about:blank",
  ], { stdio: "ignore", detached: false });

  let ws, msgId = 0;
  const pending = new Map();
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

  try {
    const targets = await waitFor(async () => {
      const list = await jget("/json/list");
      return list.some((t) => t.type === "service_worker" && /chrome-extension:/.test(t.url)) ? list : null;
    }, 20000, "extension service worker");
    console.log("targets:", targets.map((t) => t.type + " " + t.url).join(" | "));

    // Chrome always has built-in extension service workers, so identify OUR
    // extension from the management page instead of trusting the first match.
    const tab = await jget("/json/new?" + encodeURIComponent("chrome://extensions/"), { method: "PUT" });
    ws = new WebSocket(tab.webSocketDebuggerUrl);
    await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
    ws.onmessage = (ev) => {
      const m = JSON.parse(ev.data);
      if (m.id && pending.has(m.id)) {
        const p = pending.get(m.id);
        pending.delete(m.id);
        if (m.error) p.reject(new Error(JSON.stringify(m.error)));
        else p.resolve(m.result);
      }
    };
    await send("Runtime.enable");
    await sleep(1500);
    const info = await evaluate(`new Promise((resolve) => {
      if (!chrome.developerPrivate) return resolve({ error: 'developerPrivate unavailable' });
      chrome.developerPrivate.getExtensionsInfo({ includeDisabled: true, includeTerminated: true }, (items) => {
        resolve(items.map((i) => ({ id: i.id, name: i.name, path: i.path, state: i.state })));
      });
    })`);
    const mine = (info || []).find((i) => i.name && /OpenFill/i.test(i.name)) || (info || []).find((i) => i.path && path.resolve(i.path) === path.resolve(ext));
    if (!mine) throw new Error("could not identify the OpenFill extension: " + JSON.stringify(info).slice(0, 500));
    const id = mine.id;
    console.log("extension id:", id, "| state:", mine.state);

    await send("Page.enable");
    await send("Page.navigate", { url: "chrome-extension://" + id + "/options.html" });
    await waitEval("document.readyState==='complete' && document.getElementById('provider')", 15000, "options page load");
    try {
      await waitEval("document.getElementById('provider').options.length>0 && document.getElementById('baseUrl').value.length>0 && document.getElementById('modelOptions').options.length>0", 20000, "options settings load");
    } catch (e) {
      const diag = await evaluate(`(() => ({
        href: location.href, title: document.title, ready: document.readyState,
        body: (document.body && document.body.innerText || '').slice(0, 300),
        hasOF: !!window.__OF,
        ofKeys: window.__OF ? Object.keys(window.__OF) : [],
        providerOpts: document.getElementById('provider') ? document.getElementById('provider').options.length : -1,
        scripts: [...document.scripts].map(s => s.src),
      }))()`).catch((e2) => ({ evalError: String(e2) }));
      console.error("options diagnostics:", JSON.stringify(diag, null, 2));
      throw e;
    }

    let checks = 0, fails = 0;
    const check = (name, ok, extra) => {
      checks++; if (!ok) fails++;
      console.log((ok ? "PASS  " : "FAIL  ") + name + (ok ? "" : "  " + JSON.stringify(extra || "")));
    };

    const initial = await evaluate(`(() => ({
      provider: document.getElementById('provider').value,
      providers: [...document.getElementById('provider').options].map(o => o.value),
      baseUrl: document.getElementById('baseUrl').value,
      model: document.getElementById('model').value,
      keyLen: document.getElementById('apiKey').value.length,
      modelOptions: [...document.getElementById('modelOptions').options].map(o => o.value),
      status: document.getElementById('connStatus').textContent,
      workRows: document.querySelectorAll('#workHistory .hist-row').length,
      eduRows: document.querySelectorAll('#educationHistory .hist-row').length,
      aiHistory: !!document.getElementById('aiHistory'),
    }))()`);
    check("default provider is Mercury", initial.provider === "mercury", initial);
    check("Mercury base URL", initial.baseUrl === "https://api.inceptionlabs.ai/v1", initial);
    check("Mercury default model", initial.model === "mercury-3", initial);
    check("Mercury key present", initial.keyLen > 20, initial);
    check("Cline selectable", initial.providers.includes("cline"), initial);
    check("Groq selectable", initial.providers.includes("groq"), initial);
    check("model list includes mercury-3", initial.modelOptions.includes("mercury-3"), initial);
    check("two job forms by default", initial.workRows === 2, initial.workRows);
    check("two education forms by default", initial.eduRows === 2, initial.eduRows);
    check("AI-fill history button present", initial.aiHistory, initial);

    // ---- switch to Cline and back: each provider keeps its own credentials ----
    const mercuryKeyLen = initial.keyLen;
    await evaluate(`(() => { const s=document.getElementById('provider'); s.value='cline'; s.dispatchEvent(new Event('change',{bubbles:true})); return true; })()`);
    const cline = await waitEval(`(() => {
      const b=document.getElementById('baseUrl').value, k=document.getElementById('apiKey').value, m=document.getElementById('model').value;
      return b.includes('cline.bot') && k.length>20 && m ? {b,kLen:k.length,m,status:document.getElementById('connStatus').textContent} : false;
    })()`, 15000, "Cline switch");
    check("Cline base URL", /cline\.bot/.test(cline.b), cline);
    check("Cline key retained", cline.kLen > 20, cline);
    check("Cline model", /:free$/.test(cline.m), cline);

    // ---- Groq: a third provider with its own endpoint, model and key ----
    await evaluate(`(() => { const s=document.getElementById('provider'); s.value='groq'; s.dispatchEvent(new Event('change',{bubbles:true})); return true; })()`);
    const groq = await waitEval(`(() => {
      const b=document.getElementById('baseUrl').value, m=document.getElementById('model').value;
      return b.includes('groq.com') && m ? {b,m,kLen:document.getElementById('apiKey').value.length} : false;
    })()`, 15000, "Groq switch");
    check("Groq base URL", /api\.groq\.com\/openai\/v1/.test(groq.b), groq);
    check("Groq default model", groq.m === "openai/gpt-oss-120b", groq);
    check("Groq does not reuse the Mercury key", groq.kLen !== mercuryKeyLen, { got: groq.kLen, mercury: mercuryKeyLen });

    const GROQ_KEY = "gsk_e2e_test_key_not_a_real_credential";
    await evaluate(`(() => {
      const k = document.getElementById('apiKey');
      k.value = ${JSON.stringify(GROQ_KEY)};
      k.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    })()`);
    await sleep(400);
    const groqSaved = await evaluate(`new Promise(r => chrome.storage.local.get(['settings'], v => {
      const s = (v.settings || {}).providerConfigs || {};
      r({ active: (v.settings || {}).provider, groq: (s.groq || {}).apiKey || "", mercury: (s.mercury || {}).apiKey || "" });
    }))`);
    check("Groq key saved under its own provider", groqSaved.groq === GROQ_KEY, { active: groqSaved.active, len: groqSaved.groq.length });
    check("saving Groq leaves the Mercury key alone", groqSaved.mercury.length === mercuryKeyLen, { got: groqSaved.mercury.length, want: mercuryKeyLen });

    await evaluate(`(() => { const s=document.getElementById('provider'); s.value='mercury'; s.dispatchEvent(new Event('change',{bubbles:true})); return true; })()`);
    const back = await waitEval(`(() => {
      const b=document.getElementById('baseUrl').value, k=document.getElementById('apiKey').value, m=document.getElementById('model').value;
      return b.includes('inceptionlabs') && m==='mercury-3' ? {b,kLen:k.length,m} : false;
    })()`, 15000, "Mercury switch back");
    check("Mercury key preserved after round-trip", back.kLen === mercuryKeyLen, { got: back.kLen, want: mercuryKeyLen });

    // ---- live Test AI models (real network, Mercury should be fast) ----
    await evaluate(`document.getElementById('testModels').click()`);
    const testOut = await waitEval(`(() => {
      const t=document.getElementById('testResults').textContent;
      const busy=document.getElementById('testModels').disabled;
      return (!busy && t.includes('mercury-3')) ? t : false;
    })()`, 30000, "live model test");
    check("live test reaches mercury-3", /✓ mercury-3/.test(testOut), testOut);
    console.log("  test output: " + testOut.replace(/\n/g, " | ").slice(0, 220));

    // ---- upload the glued + clean Sample fixtures as a multi-file merge ----
    const glued = fs.readFileSync(path.join(root, "tools/resume-sample-glued.txt"), "utf8");
    const clean = fs.readFileSync(path.join(root, "tools/resume-sample-clean.txt"), "utf8");
    await evaluate(`(() => {
      const dt = new DataTransfer();
      dt.items.add(new File([${JSON.stringify(glued)}], "resume-sample-glued.txt", { type: "text/plain" }));
      dt.items.add(new File([${JSON.stringify(clean)}], "resume-sample-clean.txt", { type: "text/plain" }));
      const inp = document.getElementById('resumeFile');
      inp.files = dt.files;
      inp.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    })()`);
    const imported = await waitEval(`(() => {
      const t=document.getElementById('resumeState').textContent;
      const ready = !document.getElementById('retryMapping').disabled && (
        /mapped via|no AI needed|profile already complete|AI mapping failed|mapping crashed/i.test(t)
      );
      if (!ready) return false;
      return {
        state: t,
        fullName: document.getElementById('pf_fullName').value,
        email: document.getElementById('pf_email').value,
        phone: document.getElementById('pf_phone').value,
        degree: document.getElementById('pf_degree').value,
        major: document.getElementById('pf_major').value,
        school: document.getElementById('pf_school').value,
        gradYear: document.getElementById('pf_gradYear').value,
        title: document.getElementById('pf_currentTitle').value,
        company: document.getElementById('pf_currentCompany').value,
        years: document.getElementById('pf_yearsExperience').value,
        city: document.getElementById('pf_city').value,
        linkedin: document.getElementById('pf_linkedin').value,
        gender: document.getElementById('pf_gender').value,
        veteran: document.getElementById('pf_veteran').value,
        disability: document.getElementById('pf_disability').value,
        master: document.getElementById('resumeText').value,
        workRows: document.querySelectorAll('#workHistory .hist-row').length,
        eduRows: document.querySelectorAll('#educationHistory .hist-row').length,
        workCompanies: [...document.querySelectorAll('#workHistory [data-f="company"]')].map((i) => i.value).filter(Boolean),
        workTitles: [...document.querySelectorAll('#workHistory [data-f="title"]')].map((i) => i.value).filter(Boolean),
        workStarts: [...document.querySelectorAll('#workHistory [data-f="start"]')].map((i) => i.value).filter(Boolean),
        workEnds: [...document.querySelectorAll('#workHistory [data-f="end"]')].map((i) => i.value).filter(Boolean),
        workSummaries: [...document.querySelectorAll('#workHistory [data-f="summary"]')].map((i) => i.value).filter(Boolean),
        eduDegrees: [...document.querySelectorAll('#educationHistory [data-f="degree"]')].map((i) => i.value).filter(Boolean),
        eduSchools: [...document.querySelectorAll('#educationHistory [data-f="school"]')].map((i) => i.value).filter(Boolean),
      };
    })()`, 90000, "resume import + mapping");

    check("merged name", imported.fullName === "Sample Tester", imported.fullName);
    check("merged email", imported.email === "sample.tester@example.com", imported.email);
    check("merged phone/country code", imported.phone === "5550212345", imported.phone);
    check("highest degree (M.S., not B.E.)", imported.degree === "M.S.", imported.degree);
    check("major", imported.major === "Industrial Engineering/Operations", imported.major);
    check("school matches M.S.", /Sample Institute Mumbai/i.test(imported.school), imported.school);
    check("graduation year", imported.gradYear === "2003", imported.gradYear);
    check("current title", /Director/i.test(imported.title) && /Supply Chain/i.test(imported.title), imported.title);
    check("current company", /Consumer|F&B/i.test(imported.company), imported.company);
    check("years experience", imported.years === "24", imported.years);
    check("city", imported.city === "Sample Nagar", imported.city);
    check("LinkedIn URL has no glued heading", /linkedin\.com\/in\/sample-tester$/i.test(imported.linkedin), imported.linkedin);
    check("EEO not inferred", !imported.gender && !imported.veteran && !imported.disability, { g: imported.gender, v: imported.veteran, d: imported.disability });
    check("complete local parse skips AI (no false failure)", /no AI needed|profile already complete/i.test(imported.state) && !/AI mapping failed/i.test(imported.state), imported.state);
    const nameLines = imported.master.split("\n").filter((l) => l.trim() === "SAMPLE TESTER").length;
    check("dedupe collapsed the duplicated name line", nameLines === 1, { nameLines, len: imported.master.length });
    check("master keeps non-profile detail (Kinaxis)", /Kinaxis/i.test(imported.master), null);
    check("master keeps certifications (Oliver Wight)", /Oliver Wight/i.test(imported.master), null);
    check("master keeps detailed achievements", /ASRS|detention|demurrage/i.test(imported.master), null);
    check("work history rows include all five companies", imported.workRows >= 5 &&
      ["McCain", "Welspun", "Dyson", "Accenture"].every((c) => imported.workCompanies.some((v) => v.toLowerCase().includes(c.toLowerCase()))), imported.workCompanies);
    check("work history keeps role + duration", imported.workTitles.length >= 5 &&
      imported.workStarts.length >= 4 && imported.workEnds.length >= 4 &&
      imported.workEnds.includes("Present"), { titles: imported.workTitles.length, starts: imported.workStarts, ends: imported.workEnds });
    check("work history keeps contributions", imported.workSummaries.some((s) => /ASRS|control tower|sourcing/i.test(s)), imported.workSummaries.map((s) => s.slice(0, 40)));
    check("education history rows include M.S. and B.E.", imported.eduRows >= 2 &&
      imported.eduDegrees.some((d) => d === "M.S.") && imported.eduDegrees.some((d) => /B\.E\./.test(d)), imported.eduDegrees);
    check("education history keeps schools", imported.eduSchools.some((s) => /Sample Institute/i.test(s)) && imported.eduSchools.some((s) => /Sample|Gauhati/i.test(s)), imported.eduSchools);
    console.log("  import status: " + imported.state.replace(/\s+/g, " ").slice(0, 240));
    console.log("  master chars: " + imported.master.length + " | degree=" + imported.degree + " | school=" + imported.school);

    // ---- save profile, verify full master persists and EEO stays blank ----
    await evaluate(`document.getElementById('saveProfile').click()`);
    const saved = await waitEval(`new Promise(r => chrome.storage.local.get(['profile','settings'], v => {
      const p=v.profile||{}, s=v.settings||{};
      r(p.resumeText ? {
        resumeLen: p.resumeText.length,
        hasKinaxis: /Kinaxis/i.test(p.resumeText),
        hasOliver: /Oliver Wight/i.test(p.resumeText),
        degree: p.degree, veteran: p.veteran, disability: p.disability,
        workCount: Array.isArray(p.workHistory) ? p.workHistory.length : -1,
        workOk: Array.isArray(p.workHistory) && p.workHistory.some((w) => /McCain/i.test(w.company || "") && /ASRS/i.test(w.summary || "")),
        eduCount: Array.isArray(p.educationHistory) ? p.educationHistory.length : -1,
        eduOk: Array.isArray(p.educationHistory) && p.educationHistory.some((e) => /Sample Institute/i.test(e.school || "")) && p.educationHistory.some((e) => /Sample|Gauhati/i.test(e.school || "")),
        provider: s.provider,
        mercuryKeyLen: ((s.providerConfigs||{}).mercury||{}).apiKey ? s.providerConfigs.mercury.apiKey.length : 0,
        clineKeyLen: ((s.providerConfigs||{}).cline||{}).apiKey ? s.providerConfigs.cline.apiKey.length : 0,
        groqKeyLen: ((s.providerConfigs||{}).groq||{}).apiKey ? s.providerConfigs.groq.apiKey.length : 0,
      } : false);
    }))`, 15000, "profile save");
    check("saved master is the full text", saved.resumeLen > 1000 && saved.hasKinaxis && saved.hasOliver, saved);
    check("saved degree is M.S.", saved.degree === "M.S.", saved);
    check("saved EEO blank", !saved.veteran && !saved.disability, saved);
    check("saved work history", saved.workCount >= 5 && saved.workOk, { count: saved.workCount, ok: saved.workOk });
    check("saved education history", saved.eduCount >= 2 && saved.eduOk, { count: saved.eduCount, ok: saved.eduOk });

    // ---- add-another-company button appends and saves a form ----
    await evaluate(`(() => {
      document.getElementById('addWork').click();
      const rows = [...document.querySelectorAll('#workHistory .hist-row')];
      const row = rows[rows.length - 1];
      row.querySelector('[data-f="company"]').value = 'Manual Test Co';
      row.querySelector('[data-f="title"]').value = 'Test Role';
      row.querySelector('[data-f="start"]').value = '2020';
      row.querySelector('[data-f="end"]').value = '2021';
      row.querySelector('[data-f="summary"]').value = 'Manual contribution';
      return true;
    })()`);
    await evaluate(`document.getElementById('saveProfile').click()`);
    const manual = await waitEval(`new Promise(r => chrome.storage.local.get(['profile'], v => {
      const w = (v.profile && v.profile.workHistory) || [];
      const hit = w.find((x) => x.company === 'Manual Test Co');
      r(hit ? { count: w.length, title: hit.title, summary: hit.summary } : false);
    }))`, 15000, "manual work row save");
    check("add-another-company form appends + saves", manual.count >= 6 && manual.title === "Test Role" && manual.summary === "Manual contribution", manual);

    await send("Page.reload", { ignoreCache: true });
    await waitEval("document.readyState==='complete' && document.querySelectorAll('#workHistory .hist-row').length>=6", 20000, "options reload after manual row");
    const manualShown = await evaluate(`[...document.querySelectorAll('#workHistory [data-f="company"]')].map((i) => i.value).includes('Manual Test Co')`);
    check("added company persists after reload", manualShown, manualShown);
    check("saved active provider is Mercury", saved.provider === "mercury", saved);
    check("all three provider keys persisted",
      saved.mercuryKeyLen > 20 && saved.clineKeyLen > 20 && saved.groqKeyLen === GROQ_KEY.length,
      { mercury: saved.mercuryKeyLen, cline: saved.clineKeyLen, groq: saved.groqKeyLen });

    // ---- migration from the old single-provider (Cline) build ----
    // Seed pre-Mercury settings, reload, and verify cfg() keeps the old Cline
    // credentials while activating Mercury as the default.
    const OLD_KEY = "sk_old_cline_key_for_migration_test";
    await evaluate(`new Promise(r => chrome.storage.local.clear(() => chrome.storage.local.set({ settings: {
      baseUrl: 'https://api.cline.bot/api/v1',
      apiKey: ${JSON.stringify(OLD_KEY)},
      model: 'old/model:free',
      aiAnswersEnabled: true,
    } }, r)))`);
    await send("Page.reload", { ignoreCache: true });
    await waitEval("document.readyState==='complete' && document.getElementById('provider') && document.getElementById('provider').options.length>0 && document.getElementById('baseUrl').value.length>0", 20000, "options reload after migration seed");
    const mig = await evaluate(`new Promise(r => chrome.storage.local.get(['settings'], v => {
      const s = v.settings || {};
      r({
        provider: s.provider,
        baseUrl: s.baseUrl,
        model: s.model,
        cline: (s.providerConfigs || {}).cline || {},
        mercury: (s.providerConfigs || {}).mercury || {},
      });
    }))`);
    check("migration keeps old Cline key", mig.cline.apiKey === OLD_KEY, mig);
    check("migration keeps old Cline model", mig.cline.model === "old/model:free", mig);
    check("migration activates Mercury", mig.provider === "mercury" && /inceptionlabs/.test(mig.baseUrl) && mig.model === "mercury-3", mig);
    check("migration keeps Mercury key", !!mig.mercury.apiKey && mig.mercury.apiKey.length > 20, mig);

    // ---- migration from a Groq-only settings blob ----
    // The pre-provider builds stored one flat baseUrl/apiKey/model. A Groq
    // endpoint must land under providerConfigs.groq, not be dropped.
    const GROQ_OLD = "gsk_old_groq_key_for_migration_test";
    await evaluate(`new Promise(r => chrome.storage.local.clear(() => chrome.storage.local.set({ settings: {
      baseUrl: 'https://api.groq.com/openai/v1',
      apiKey: ${JSON.stringify(GROQ_OLD)},
      model: 'openai/gpt-oss-20b',
    } }, r)))`);
    await send("Page.reload", { ignoreCache: true });
    await waitEval("document.readyState==='complete' && document.getElementById('provider') && document.getElementById('provider').options.length>0 && document.getElementById('baseUrl').value.length>0", 20000, "options reload after Groq migration seed");
    const gmig = await evaluate(`new Promise(r => chrome.storage.local.get(['settings'], v => {
      const s = v.settings || {};
      r({ provider: s.provider, groq: (s.providerConfigs || {}).groq || {} });
    }))`);
    check("migration keeps a Groq key under Groq", gmig.groq.apiKey === GROQ_OLD && gmig.groq.model === "openai/gpt-oss-20b", { len: (gmig.groq.apiKey || "").length, model: gmig.groq.model });
    check("migration from Groq still activates Mercury", gmig.provider === "mercury", gmig.provider);

    // ---- retired key rotation ----
    // A profile saved by an older build still holds the previous pre-wired
    // Mercury key. cfg() must swap it for the current one without the user
    // pasting anything, and must persist the rotation.
    const retired = (SECRETS.retiredKeys || [])[0];
    if (retired && SECRETS.apiKey) {
      await evaluate(`new Promise(r => chrome.storage.local.get(['settings'], v => {
        const s = v.settings || {};
        s.apiKey = ${JSON.stringify(retired)};
        s.providerConfigs = Object.assign({}, s.providerConfigs, {
          mercury: Object.assign({}, (s.providerConfigs || {}).mercury, { apiKey: ${JSON.stringify(retired)} }),
        });
        chrome.storage.local.set({ settings: s }, r);
      }))`);
      await send("Page.reload", { ignoreCache: true });
      await waitEval("document.readyState==='complete' && document.getElementById('provider') && document.getElementById('provider').options.length>0 && document.getElementById('apiKey').value.length>20", 20000, "options reload after retired key seed");
      const rot = await evaluate(`new Promise(r => chrome.storage.local.get(['settings'], v => {
        const s = v.settings || {};
        r({ flat: s.apiKey, mercury: ((s.providerConfigs || {}).mercury || {}).apiKey, shown: document.getElementById('apiKey').value });
      }))`);
      check("retired Mercury key rotated", rot.flat === SECRETS.apiKey && rot.mercury === SECRETS.apiKey, { flat: String(rot.flat).slice(-6), mercury: String(rot.mercury).slice(-6) });
      check("options shows the current key", rot.shown === SECRETS.apiKey, String(rot.shown).slice(-6));
    }

    // ---- service-worker answer path (no explicit model) works on the default ----
    const answer = await evaluate(`new Promise(r => chrome.runtime.sendMessage({
      type: 'llmChat',
      messages: [{ role: 'user', content: 'Reply with exactly: PONG' }],
      temperature: 0.7,
      maxTokens: 500,
      timeoutMs: 15000,
    }, r))`);
    check("SW answer path works on Mercury", answer && answer.ok && /PONG/i.test(answer.content || ""), answer);

    console.log("\n" + (fails ? fails + " FAILED of " + checks : "ALL OPTIONS E2E CHECKS PASSED (" + checks + ")"));
    process.exitCode = fails ? 1 : 0;
  } finally {
    try { ws && ws.close(); } catch {}
    try { proc.kill(); } catch {}
    await sleep(500);
    try { fs.rmSync(profile, { recursive: true, force: true }); } catch {}
  }
})().catch((e) => {
  console.error("E2E ERROR:", e && e.stack || e);
  process.exit(1);
});
