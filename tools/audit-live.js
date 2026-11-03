/* Read-only live-site field audit for OpenFill.
 *
 * Loads a public application page with the unpacked extension, seeds a profile,
 * then runs the same parser + deterministic matcher the Fill button uses. It
 * never clicks Fill and never submits anything. Use it to see which labels a
 * real ATS exposes and which ones OpenFill still leaves manual.
 *
 * Run:
 *   node tools/audit-live.js https://boards.greenhouse.io/figma/jobs/5813967004
 *   node tools/audit-live.js <url> --profile=tools/sample-test-profile.json --json
 *   node tools/audit-live.js <url> --selects
 *   node tools/audit-live.js <url> --dom
 */
const fs = require("fs");
const path = require("path");
const os = require("os");
const { spawn } = require("child_process");

const root = path.join(__dirname, "..");
const ext = path.join(root, "extension");
const args = process.argv.slice(2);
const url = args.find((a) => /^https?:\/\//.test(a));
const profileArg = (args.find((a) => a.startsWith("--profile=")) || "").split("=")[1];
const asJson = args.includes("--json");
const dumpSelects = args.includes("--selects");
const dumpDom = args.includes("--dom");

if (!url) {
  console.error("Usage: node tools/audit-live.js <https://application-url> [--profile=path] [--json] [--selects] [--dom]");
  process.exit(2);
}

const profilePath = profileArg
  ? path.resolve(profileArg)
  : path.join(__dirname, "sample-test-profile.json");
const rawProfile = JSON.parse(fs.readFileSync(profilePath, "utf8"));
const profile = rawProfile.profile || rawProfile;
const settings = {
  provider: "mercury",
  baseUrl: "http://127.0.0.1:1/v1",
  apiKey: "offline-audit",
  model: "mercury-3",
  aiAnswersEnabled: false,
};
const profileDir = path.join(os.tmpdir(), "of-live-audit-" + Date.now());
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

(async () => {
  fs.mkdirSync(profileDir, { recursive: true });
  const chrome = process.env.CHROME || findChromium();
  const port = 9600 + Math.floor(Math.random() * 200);
  const proc = spawn(chrome, [
    "--headless=new",
    "--remote-debugging-port=" + port,
    "--user-data-dir=" + profileDir,
    "--disable-extensions-except=" + ext,
    "--load-extension=" + ext,
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-gpu",
    "--window-size=1440,1200",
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
  const contexts = [];
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    if (m.method === "Runtime.executionContextCreated") {
      const c = m.params && m.params.context;
      if (c) contexts.push(c);
    } else if (m.method === "Runtime.executionContextsCleared") {
      contexts.length = 0;
    } else if (m.method === "Runtime.executionContextDestroyed") {
      const id = m.params && m.params.executionContextId;
      const i = contexts.findIndex((c) => c.id === id);
      if (i >= 0) contexts.splice(i, 1);
    }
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
  const evaluate = async (expression, contextId) => {
    const params = { expression, awaitPromise: true, returnByValue: true };
    if (contextId != null) params.contextId = contextId;
    const r = await send("Runtime.evaluate", params);
    if (r.exceptionDetails) throw new Error("page exception: " + JSON.stringify(r.exceptionDetails).slice(0, 600));
    return r.result && r.result.value;
  };
  const ofContexts = async () => {
    const out = [];
    for (const c of contexts) {
      if (!c || !c.auxData || c.auxData.isDefault) continue;
      try {
        if (await evaluate("!!(window.__OF && window.__OF.parser && window.__OF.matcher)", c.id)) out.push(c.id);
      } catch {}
    }
    return out;
  };

  try {
    await send("Runtime.enable");
    await send("Page.enable");
    await send("Page.navigate", { url: "chrome-extension://" + extId + "/popup.html" });
    await waitFor(() => evaluate("document.readyState==='complete' && !!chrome.storage"), 15000, "popup");
    await evaluate(`new Promise(r => chrome.storage.local.set(${JSON.stringify({ profile, settings })}, r))`);

    await send("Page.navigate", { url });
    await waitFor(() => evaluate("document.readyState==='complete'"), 30000, "live page");
    await waitFor(async () => (await ofContexts()).length > 0, 30000, "OpenFill content script");
    await sleep(5000);

    const ids = await ofContexts();
    const frames = [];
    for (const id of ids) {
      try {
        const result = await evaluate(`(() => {
          const profile = ${JSON.stringify(profile)};
          const scanned = window.__OF.parser.parseForm(document);
          const fields = window.__OF.matcher.matchFields(scanned, profile);
          const planned = window.__OF.historyFill ? window.__OF.historyFill.plan(fields, profile) : 0;
          const provider = window.__OF.sites && window.__OF.sites.detect ? window.__OF.sites.detect() : null;
          const clean = (s) => String(s == null ? "" : s).replace(/\\s+/g, " ").trim().slice(0, 120);
          const headings = window.__OF.historyFill && window.__OF.historyFill.boundaries
            ? window.__OF.historyFill.boundaries().map((b) => ({ el: b.el, text: b.text }))
            : [...document.querySelectorAll('h1,h2,h3,h4,h5,h6,legend,[role=heading]')]
              .filter((h) => (h.innerText || '').trim())
              .filter((h) => window.__OF.historyFill && window.__OF.historyFill.headingInfo(clean(h.innerText)))
              .map((h) => ({ el: h, text: clean(h.innerText) }));
          const headingFor = (el) => {
            let last = "";
            for (const h of headings) {
              if (h.el.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING) last = h.text;
            }
            return last;
          };
          return {
            href: location.href,
            title: document.title,
            provider: provider && (provider.label || provider.id) || "",
            planned,
            fields: fields.map((f) => ({
              i: f.index,
              kind: f.kind,
              label: clean(f.label || f.placeholder || f.name || f.id),
              name: clean(f.name || f.id),
              required: !!f.required,
              key: f.profileKey || "",
              conf: f.confidence == null ? null : Math.round(Number(f.confidence) * 100) / 100,
              manual: f.manualHint || "",
              history: f.historyValue == null ? "" : clean(f.historyValue),
              historyReason: f.historyReason || "",
              heading: headingFor(f.el),
            })),
          };
        })()`, id);
        if (result && result.fields && result.fields.length) frames.push(result);
      } catch {}
    }

    const all = [];
    for (const frame of frames) {
      for (const f of frame.fields) all.push(Object.assign({ frame: frame.href }, f));
    }
    const mapped = all.filter((f) => f.key || f.history);
    const unmatched = all.filter((f) => !f.key && !f.history);

    if (asJson) {
      console.log(JSON.stringify({ url, frames: frames.map((f) => ({ href: f.href, title: f.title, provider: f.provider, planned: f.planned || 0 })), fields: all }, null, 2));
    } else {
      console.log("LIVE AUDIT (read-only) — " + url);
      console.log("Title: " + ((frames[0] && frames[0].title) || "(none)"));
      console.log("Provider: " + ((frames[0] && frames[0].provider) || "(not detected)"));
      console.log("Frames with fields: " + frames.length);
      console.log("Fields: " + all.length + " | mapped: " + mapped.length + " | unmatched: " + unmatched.length);
      console.log("History rows planned: " + frames.reduce((n, f) => n + (f.planned || 0), 0));
      console.log("\n-- unmatched --");
      for (const f of unmatched) {
        console.log([f.i, f.kind, f.required ? "required" : "", f.heading, f.manual, f.historyReason, f.label, f.name].filter(Boolean).join(" | "));
      }
      console.log("\n-- mapped --");
      for (const f of mapped) {
        console.log([f.i, f.kind, f.key || "history", f.conf, f.history || "", f.heading, f.label, f.name].filter(Boolean).join(" | "));
      }
      if (dumpSelects) {
        const id = ids[0];
        if (id != null) {
          const selects = await evaluate(`[...document.querySelectorAll('select')].map((s) => {
            const chain = [];
            let p = s.parentElement;
            for (let d = 0; p && d < 4; d++, p = p.parentElement) {
              chain.push((p.innerText || '').replace(/\\s+/g, ' ').trim().slice(0, 160));
            }
            return {
              name: s.name, id: s.id, aria: s.getAttribute('aria-label'),
              labels: [...(s.labels || [])].map((l) => (l.innerText || '').replace(/\\s+/g, ' ').trim().slice(0, 80)),
              prev: (s.previousElementSibling && s.previousElementSibling.innerText || '').replace(/\\s+/g, ' ').trim().slice(0, 80),
              parent: (s.parentElement && s.parentElement.innerText || '').replace(/\\s+/g, ' ').trim().slice(0, 120),
              opts: [...s.options].slice(0, 3).map((o) => o.textContent.trim()),
              html: String(s.outerHTML || '').slice(0, 500),
              chain,
            };
          })`, id);
          console.log("\n-- selects --");
          for (const s of selects) console.log(JSON.stringify(s));
        }
      }
      if (dumpDom) {
        const id = ids[0];
        if (id != null) {
          const dom = await evaluate(`(() => {
            const clean = (s) => String(s == null ? '' : s).replace(/\\s+/g, ' ').trim().slice(0, 120);
            const heads = [...document.querySelectorAll('h1,h2,h3,h4,h5,h6,legend,[role=heading]')].map((h) => ({
              tag: h.tagName, text: clean(h.innerText), cls: String(h.className || '').slice(0, 100),
              info: window.__OF.historyFill
                ? (window.__OF.historyFill.headingInfo(clean(h.innerText)) || window.__OF.historyFill.sectionHeadingInfo(clean(h.innerText)))
                : null,
            }));
            const sections = [...document.querySelectorAll('label,span')].map((el) => ({
              tag: el.tagName, text: clean(el.innerText), cls: String(el.className || '').slice(0, 100),
              info: window.__OF.historyFill ? window.__OF.historyFill.sectionHeadingInfo(clean(el.innerText)) : null,
            })).filter((s) => s.info);
            const pick = [...document.querySelectorAll('input,select,textarea')]
              .filter((el) => /school|degree|field of study|start date|end date|company/i.test(
                [el.name, el.id, el.getAttribute('aria-label'), el.previousElementSibling && el.previousElementSibling.innerText].join(' ')
              ))
              .map((el) => {
                const chain = [];
                let p = el.parentElement;
                for (let d = 0; p && d < 10; d++, p = p.parentElement) {
                  chain.push({ tag: p.tagName, cls: String(p.className || '').slice(0, 100), text: clean(p.innerText) });
                }
                return { name: el.name, id: el.id, tag: el.tagName, chain };
              });
            return { heads, sections, pick };
          })()`, id);
          console.log("\n-- dom --");
          console.log(JSON.stringify(dom, null, 1));
        }
      }
    }
  } finally {
    try { ws && ws.close(); } catch {}
    try { proc.kill(); } catch {}
    await sleep(400);
    try { fs.rmSync(profileDir, { recursive: true, force: true }); } catch {}
  }
})().catch((e) => { console.error(e); process.exitCode = 1; });
