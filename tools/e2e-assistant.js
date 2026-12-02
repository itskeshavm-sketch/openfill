/* End-to-end check for the Options assistant tab.
 *
 * A local fake OpenAI-compatible server stands in for the provider, so this
 * runs offline and deterministic. It verifies:
 *   - the local gap greeting asks for date of birth without any AI call
 *   - the system prompt carries the uploaded resume text + file names
 *   - chat facts auto-apply to profile/history/answers and auto-save
 *   - EEO keys returned by a model are rejected
 *   - work authorization is ignored unless the user states it explicitly
 *   - chat history survives a reload; Clear chat regenerates the greeting
 *
 * Run: node tools/e2e-assistant.js
 */
const fs = require("fs");
const path = require("path");
const os = require("os");
const http = require("http");
const { spawn } = require("child_process");

const root = path.join(__dirname, "..");
const ext = path.join(root, "extension");
const profileDir = path.join(os.tmpdir(), "of-assistant-e2e-" + Date.now());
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

const RESUME_MARKER = "RESUME-MARKER-ASSISTANT-42";
const resumeText = [
  "Alex Example — operations analyst.",
  RESUME_MARKER,
  "Example College, B.A., History, May 1817 – December 1819.",
  "Northwind Logistics — Operations Analyst, Jan 2021 – Present.",
].join("\n");

const profile = {
  firstName: "Alex",
  lastName: "Example",
  email: "alex@example.com",
  phone: "5550100",
  resumeText,
  workHistory: [],
  educationHistory: [],
};

const settings = {
  provider: "mercury",
  baseUrl: "",
  apiKey: "fake-assistant-key",
  model: "fake-mercury",
  aiAnswersEnabled: true,
  providerConfigs: {},
};

const resumeFiles = {
  r_assistant: {
    name: "uploaded-resume.pdf",
    type: "application/pdf",
    data: "",
    savedAt: new Date().toISOString(),
  },
};

let FAKE_BASE = "";
let requests = [];
let emptyOnce = 0;

function replyFor(body) {
  const messages = Array.isArray(body.messages) ? body.messages : [];
  const user = [...messages].reverse().find((m) => m.role === "user");
  const text = String((user && user.content) || "");
  if (/what'?s missing|missing in my profile/i.test(text)) {
    return { reply: "Your date of birth isn't set. What is it?", questions: ["What is your date of birth?"] };
  }
  if (/date of birth|born/i.test(text)) {
    return { reply: "Saved your date of birth.", profile: { dob: "14 May 1817" } };
  }
  if (/college|studied|degree/i.test(text)) {
    return {
      reply: "Added your college.",
      educationHistory: [{
        university: "Example College",
        degree: "B.A.",
        fieldofstudy: "History",
        from: "May 1817",
        to: "December 1819",
      }],
    };
  }
  if (/why do you want|save this answer/i.test(text)) {
    return {
      reply: "Saved that answer.",
      answers: { "why do you want to join acme": "Because supply chains matter." },
    };
  }
  if (/authorized to work|authorised to work|sponsorship|work visa/i.test(text)) {
    return {
      reply: "Saved your work authorization.",
      profile: { workCountries: "India, United States", sponsorship: "No" },
    };
  }
  if (/live in|relocat/i.test(text)) {
    return {
      reply: "Noted where you live.",
      profile: { workCountries: "India, United States", sponsorship: "No" },
    };
  }
  if (/notice period/i.test(text)) {
    return {
      reply: "Added your notice period.",
      customFields: [{ label: "Notice Period", value: /60/.test(text) ? "60 days" : "30 days" }],
    };
  }
  if (/role|company|work/i.test(text)) {
    return {
      reply: "Added that role.",
      workHistory: [{
        company: "Northwind Logistics",
        role: "Operations Analyst",
        from: "Jan 2021",
        to: "Present",
        contributions: "Built weekly capacity and exception reports.",
      }],
    };
  }
  if (/male|veteran|disability|gender|ethnicity/i.test(text)) {
    return {
      reply: "I don't store EEO details.",
      profile: { gender: "Male", ethnicity: "Asian", veteran: "Yes", disability: "Yes" },
    };
  }
  return { reply: "Got it." };
}

(async () => {
  fs.mkdirSync(profileDir, { recursive: true });
  const server = http.createServer((req, res) => {
    const cors = {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Headers": "Content-Type, Authorization",
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    };
    if (req.method === "OPTIONS") {
      res.writeHead(204, cors);
      res.end();
      return;
    }
    if (req.method === "GET" && /\/models$/.test(req.url || "")) {
      res.writeHead(200, Object.assign({ "Content-Type": "application/json" }, cors));
      res.end(JSON.stringify({ data: [{ id: "fake-mercury" }, { id: "mercury-decide" }] }));
      return;
    }
    if (req.method === "POST" && /\/chat\/completions$/.test(req.url || "")) {
      let raw = "";
      req.on("data", (c) => { raw += c; });
      req.on("end", () => {
        let body = {};
        try { body = JSON.parse(raw); } catch {}
        requests.push(body);
        const lastUser = [...(Array.isArray(body.messages) ? body.messages : [])].reverse().find((m) => m && m.role === "user");
        // Simulate a reasoning model that spends its whole budget before writing
        // any content. The assistant must retry once with a larger budget.
        if (/EMPTY-ONCE/.test(String((lastUser && lastUser.content) || "")) && emptyOnce === 0) {
          emptyOnce++;
          res.writeHead(200, Object.assign({ "Content-Type": "application/json" }, cors));
          res.end(JSON.stringify({ choices: [{ message: { role: "assistant", content: "" }, finish_reason: "length" }] }));
          return;
        }
        const reply = replyFor(body);
        const content = JSON.stringify(reply);
        res.writeHead(200, Object.assign({ "Content-Type": "application/json" }, cors));
        res.end(JSON.stringify({ choices: [{ message: { role: "assistant", content } }] }));
      });
      return;
    }
    res.writeHead(404, cors);
    res.end("not found");
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  FAKE_BASE = "http://127.0.0.1:" + server.address().port + "/v1";
  settings.baseUrl = FAKE_BASE;
  settings.providerConfigs = { mercury: { baseUrl: FAKE_BASE, apiKey: settings.apiKey, model: settings.model } };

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

  async function openOptions() {
    await send("Page.navigate", { url: "chrome-extension://" + extId + "/options.html" });
    await waitEval("document.readyState==='complete' && !!document.getElementById('assistantMessages') && !!document.getElementById('pf_birthday')", 20000, "options load");
    await waitEval("(document.getElementById('assistantMessages').textContent || '').trim().length > 0", 15000, "assistant greeting");
  }

  async function sendMessage(text) {
    const before = requests.length;
    await evaluate(`(() => {
      const i = document.getElementById('assistantInput');
      i.value = ${JSON.stringify(text)};
      i.dispatchEvent(new Event('input', { bubbles: true }));
      document.getElementById('assistantSend').click();
      return true;
    })()`);
    await waitFor(() => requests.length > before, 15000, "fake provider call");
    await waitEval("!document.getElementById('assistantTyping')", 20000, "assistant reply");
    await sleep(250);
  }

  try {
    await send("Runtime.enable");
    await send("Page.enable");

    await send("Page.navigate", { url: "chrome-extension://" + extId + "/popup.html" });
    await waitEval("document.readyState==='complete' && !!chrome.storage", 15000, "popup page");
    await evaluate(`new Promise(r => chrome.storage.local.clear(() => chrome.storage.local.set(${JSON.stringify({
      profile,
      answers: {},
      resumeFiles,
      settings,
      assistantChat: [],
    })}, r)))`);

    await openOptions();

    const greet = await evaluate(`document.getElementById('assistantMessages').textContent`);
    check("greeting mentions resume context", /resume text/i.test(greet), greet);
    check("greeting asks for date of birth", /date of birth/i.test(greet), greet);
    check("assistant tab is active", await evaluate(`document.getElementById('tab-assistant').hidden === false`), true);

    // ---- a chat fact becomes structured education history + flat summary ----
    await sendMessage("I started college at Example College in May 1817 and finished in December 1819");
    check("system prompt carries the uploaded resume marker", requests[0] && /RESUME-MARKER-ASSISTANT-42/.test(requests[0].messages[0].content), requests[0] && requests[0].messages[0].content.slice(0, 200));
    check("system prompt carries uploaded file name", requests[0] && /uploaded-resume\.pdf/.test(requests[0].messages[0].content), null);
    check("system prompt forbids EEO inference", requests[0] && /Never set or infer EEO/i.test(requests[0].messages[0].content), null);

    const edu = await evaluate(`(() => ({
      text: document.getElementById('assistantMessages').textContent,
      schools: [...document.querySelectorAll('#educationHistory [data-f="school"]')].map(i => i.value),
      starts: [...document.querySelectorAll('#educationHistory [data-f="startYear"]')].map(i => i.value),
      ends: [...document.querySelectorAll('#educationHistory [data-f="endYear"]')].map(i => i.value),
      degrees: [...document.querySelectorAll('#educationHistory [data-f="degree"]')].map(i => i.value),
      chips: [...document.querySelectorAll('#assistantMessages .chip')].map(c => c.textContent),
    }))()`);
    check("assistant reply rendered", /Added your college/i.test(edu.text), edu.text.slice(0, 160));
    check("education school applied", edu.schools.includes("Example College"), edu.schools);
    check("education degree applied", edu.degrees.includes("B.A."), edu.degrees);
    check("education start year normalized", edu.starts.includes("1817"), edu.starts);
    check("education end year normalized", edu.ends.includes("1819"), edu.ends);
    check("update chip shown", edu.chips.some((c) => /Education history/.test(c)), edu.chips);

    const savedEdu = await waitEval(`new Promise(r => chrome.storage.local.get(['profile'], v => {
      const e = (v.profile && v.profile.educationHistory) || [];
      const hit = e.find(x => x.school === 'Example College');
      r(hit ? { school: hit.school, start: hit.startYear, end: hit.endYear, degree: hit.degree, flatSchool: v.profile.school } : false);
    }))`, 10000, "education auto-save");
    check("education auto-saved", savedEdu.school === "Example College" && savedEdu.start === "1817" && savedEdu.end === "1819", savedEdu);
    check("flat school derived from history", savedEdu.flatSchool === "Example College", savedEdu.flatSchool);

    // ---- birthday normalization + persistence ----
    await sendMessage("My date of birth is 14 May 1817");
    const bday = await waitEval(`new Promise(r => chrome.storage.local.get(['profile'], v => {
      const shown = document.getElementById('pf_birthday').value;
      r({ shown, stored: (v.profile || {}).birthday });
    }))`, 10000, "birthday save");
    check("birthday shown as MM/DD/YYYY", bday.shown === "05/14/1817", bday);
    check("birthday auto-saved", bday.stored === "05/14/1817", bday);

    // ---- a work role lands in the structured history ----
    await sendMessage("Add my role at Northwind Logistics as an Operations Analyst, January 2021 to present");
    const work = await evaluate(`(() => ({
      text: document.getElementById('assistantMessages').textContent,
      companies: [...document.querySelectorAll('#workHistory [data-f="company"]')].map(i => i.value),
      titles: [...document.querySelectorAll('#workHistory [data-f="title"]')].map(i => i.value),
      starts: [...document.querySelectorAll('#workHistory [data-f="start"]')].map(i => i.value),
      ends: [...document.querySelectorAll('#workHistory [data-f="end"]')].map(i => i.value),
      chips: [...document.querySelectorAll('#assistantMessages .chip')].map(c => c.textContent),
    }))()`);
    check("assistant work reply rendered", /Added that role/i.test(work.text), work.text.slice(0, 160));
    check("work company applied", work.companies.includes("Northwind Logistics"), work.companies);
    check("work title applied", work.titles.includes("Operations Analyst"), work.titles);
    check("work start normalized", work.starts.includes("Jan 2021"), work.starts);
    check("work end applied", work.ends.includes("Present"), work.ends);
    check("work update chip shown", work.chips.some((c) => /Work history/.test(c)), work.chips);
    const savedWork = await waitEval(`new Promise(r => chrome.storage.local.get(['profile'], v => {
      const w = (v.profile && v.profile.workHistory) || [];
      const hit = w.find(x => x.company === 'Northwind Logistics');
      r(hit ? { company: hit.company, title: hit.title, start: hit.start, end: hit.end } : false);
    }))`, 10000, "work auto-save");
    check("work auto-saved", savedWork.company === "Northwind Logistics" && savedWork.title === "Operations Analyst", savedWork);

    // ---- a saved answer is created and rendered ----
    await sendMessage("Save this answer: why do you want to join Acme?");
    const answer = await evaluate(`(() => ({
      text: document.getElementById('assistantMessages').textContent,
      keys: [...document.querySelectorAll('#answersGrid .a-key')].map(i => i.value),
      values: [...document.querySelectorAll('#answersGrid .a-val')].map(i => i.value),
      chips: [...document.querySelectorAll('#assistantMessages .chip')].map(c => c.textContent),
    }))()`);
    check("assistant answer reply rendered", /Saved that answer/i.test(answer.text), answer.text.slice(0, 160));
    check("saved answer key rendered", answer.keys.some((k) => /why do you want to join acme/i.test(k)), answer.keys);
    check("saved answer value rendered", answer.values.includes("Because supply chains matter."), answer.values);
    check("answer update chip shown", answer.chips.some((c) => /Saved answer/i.test(c)), answer.chips);
    const savedAnswer = await waitEval(`new Promise(r => chrome.storage.local.get(['answers'], v => {
      const hit = Object.entries(v.answers || {}).find(([k]) => /why do you want to join acme/i.test(k));
      r(hit ? { key: hit[0], value: hit[1] } : false);
    }))`, 10000, "answer auto-save");
    check("saved answer auto-saved", savedAnswer.value === "Because supply chains matter.", savedAnswer);

    // ---- a fact with no built-in key becomes a custom profile field ----
    await sendMessage("My notice period is 30 days");
    const customField = await evaluate(`(() => ({
      text: document.getElementById('assistantMessages').textContent,
      input: (document.getElementById('pf_custom_notice_period') || {}).value || '',
      label: (document.querySelector('label[for="pf_custom_notice_period"]') || {}).textContent || '',
      chips: [...document.querySelectorAll('#assistantMessages .chip')].map(c => c.textContent),
    }))()`);
    check("assistant custom-field reply rendered", /notice period/i.test(customField.text), customField.text.slice(0, 160));
    check("custom field input rendered", customField.input === "30 days", customField.input);
    check("custom field label rendered", customField.label === "Notice Period", customField.label);
    check("custom field chip shown", customField.chips.some((c) => /Notice Period/.test(c)), customField.chips);
    const savedCustom = await waitEval(`new Promise(r => chrome.storage.local.get(['profile'], v => {
      const p = v.profile || {};
      const def = (p.customFields || []).find(f => f.key === 'custom_notice_period');
      r({ value: p.custom_notice_period || '', label: def && def.label, count: (p.customFields || []).length });
    }))`, 10000, "custom field auto-save");
    check("custom field auto-saved", savedCustom.value === "30 days" && savedCustom.label === "Notice Period", savedCustom);

    await sendMessage("Actually my notice period is 60 days");
    const updatedCustom = await waitEval(`new Promise(r => chrome.storage.local.get(['profile'], v => {
      const p = v.profile || {};
      const defs = (p.customFields || []).filter(f => f.key === 'custom_notice_period');
      r({ input: (document.getElementById('pf_custom_notice_period') || {}).value || '', value: p.custom_notice_period || '', defs: defs.length });
    }))`, 10000, "custom field update");
    check("custom field value updated in place", updatedCustom.input === "60 days" && updatedCustom.value === "60 days", updatedCustom);
    check("custom field is not duplicated", updatedCustom.defs === 1, updatedCustom);

    // ---- EEO payload from the model is rejected ----
    await sendMessage("I am male and a veteran");
    const eeo = await evaluate(`(() => ({
      gender: document.getElementById('pf_gender').value,
      veteran: document.getElementById('pf_veteran').value,
      disability: document.getElementById('pf_disability').value,
      ethnicity: document.getElementById('pf_ethnicity').value,
      text: document.getElementById('assistantMessages').textContent,
    }))()`);
    check("EEO gender rejected", eeo.gender === "", eeo);
    check("EEO veteran rejected", eeo.veteran === "", eeo);
    check("EEO disability rejected", eeo.disability === "", eeo);
    check("EEO ethnicity rejected", eeo.ethnicity === "", eeo);
    const storedEeo = await evaluate(`new Promise(r => chrome.storage.local.get(['profile'], v => {
      const p = v.profile || {};
      r({ gender: p.gender || '', veteran: p.veteran || '', disability: p.disability || '', ethnicity: p.ethnicity || '' });
    }))`);
    check("EEO never persisted", !storedEeo.gender && !storedEeo.veteran && !storedEeo.disability && !storedEeo.ethnicity, storedEeo);

    // ---- work authorization changes only when the user states it ----
    await sendMessage("I live in India");
    const inferredAuth = await evaluate(`(() => ({
      countries: document.getElementById('pf_workCountries').value,
      sponsorship: document.getElementById('pf_sponsorship').value,
    }))()`);
    check("location does not infer work authorization", inferredAuth.countries === "" && inferredAuth.sponsorship === "", inferredAuth);

    await sendMessage("I am authorized to work in India and the United States, and I do not need sponsorship");
    const statedAuth = await waitEval(`new Promise(r => chrome.storage.local.get(['profile'], v => {
      const p = v.profile || {};
      r({
        countries: document.getElementById('pf_workCountries').value,
        sponsorship: document.getElementById('pf_sponsorship').value,
        storedCountries: p.workCountries || '',
        storedSponsorship: p.sponsorship || '',
      });
    }))`, 10000, "work authorization save");
    check("explicit work authorization applied", statedAuth.countries === "India, United States", statedAuth);
    check("explicit sponsorship applied", statedAuth.sponsorship === "No", statedAuth);
    check("work authorization auto-saved", statedAuth.storedCountries === "India, United States" && statedAuth.storedSponsorship === "No", statedAuth);

    // ---- an empty reasoning reply is retried with a bigger token budget ----
    const beforeEmpty = requests.length;
    await sendMessage("EMPTY-ONCE please reply");
    const emptyRun = requests.slice(beforeEmpty);
    const emptyText = await evaluate(`document.getElementById('assistantMessages').textContent`);
    check("empty reply is retried and answered", /Got it/i.test(emptyText) && !/empty reply/i.test(emptyText), emptyText.slice(-240));
    check("empty reply retry doubles the token budget",
      emptyRun.length >= 2 && Number(emptyRun[0].max_tokens) >= 2048 && Number(emptyRun[1].max_tokens) > Number(emptyRun[0].max_tokens),
      emptyRun.map((b) => b.max_tokens));

    // ---- reload: chat + updates persist ----
    await openOptions();
    const afterReload = await evaluate(`(() => ({
      chat: document.getElementById('assistantMessages').textContent,
      bday: document.getElementById('pf_birthday').value,
      school: [...document.querySelectorAll('#educationHistory [data-f="school"]')].map(i => i.value),
      company: [...document.querySelectorAll('#workHistory [data-f="company"]')].map(i => i.value),
      answers: [...document.querySelectorAll('#answersGrid .a-key')].map(i => i.value),
      countries: document.getElementById('pf_workCountries').value,
      custom: (document.getElementById('pf_custom_notice_period') || {}).value || '',
      customDef: [...document.querySelectorAll('label[for^="pf_custom_"]')].map(l => l.textContent),
    }))()`);
    check("chat history persists after reload", /Added your college/i.test(afterReload.chat) && /Saved your date of birth/i.test(afterReload.chat), afterReload.chat.slice(0, 200));
    check("profile update persists after reload", afterReload.bday === "05/14/1817", afterReload.bday);
    check("education row persists after reload", afterReload.school.includes("Example College"), afterReload.school);
    check("work row persists after reload", afterReload.company.includes("Northwind Logistics"), afterReload.company);
    check("saved answer persists after reload", afterReload.answers.some((k) => /why do you want to join acme/i.test(k)), afterReload.answers);
    check("work authorization persists after reload", afterReload.countries === "India, United States", afterReload.countries);
    check("custom field persists after reload", afterReload.custom === "60 days" && afterReload.customDef.includes("Notice Period"), afterReload);

    // ---- clear chat regenerates the local gap greeting ----
    await evaluate(`document.getElementById('assistantClear').click()`);
    await sleep(400);
    const cleared = await evaluate(`(() => ({
      chat: document.getElementById('assistantMessages').textContent,
      stored: null,
    }))()`);
    check("clear chat removes history", !/Added your college/i.test(cleared.chat), cleared.chat.slice(0, 120));
    check("clear chat regenerates gap greeting", /A few details|address|authorized to work/i.test(cleared.chat), cleared.chat);
    const storedChat = await evaluate(`new Promise(r => chrome.storage.local.get(['assistantChat'], v => r(v.assistantChat)))`);
    check("clear chat clears storage", !storedChat || (Array.isArray(storedChat) && storedChat.length === 0), storedChat);

    // ---- tab navigation still works ----
    await evaluate(`document.querySelector('.nav-item[data-tab="profile"]').click()`);
    await sleep(200);
    const nav = await evaluate(`(() => ({
      profileHidden: document.getElementById('tab-profile').hidden,
      assistantHidden: document.getElementById('tab-assistant').hidden,
      title: document.getElementById('pageTitle').textContent,
    }))()`);
    check("sidebar switches to profile", nav.profileHidden === false && nav.assistantHidden === true, nav);
    check("page title follows the tab", nav.title === "Profile", nav.title);

    console.log("\n" + (fails ? fails + " FAILED of " + checks : "ALL ASSISTANT E2E CHECKS PASSED (" + checks + ")"));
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
