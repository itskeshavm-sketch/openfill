/* OpenFill — service worker: BYOK LLM proxy, context menu, command routing.
 * The user's API key stays in chrome.storage.local and is sent ONLY to the
 * base URL the user configures. */
"use strict";

// Local pre-wired keys (src/secrets.js, gitignored). Optional — normal BYOK
// flow via the options page still takes precedence once the user saves settings.
// NOTE: importScripts resolves relative to this SW script's URL (/src/), so the
// correct relative targets are "providers.js" and "secrets.js".
try {
  importScripts("providers.js", "secrets.js");
} catch {
  /* secrets.js not present (public build) — first-run setup via options page */
}
try {
  importScripts("jobSearch.js");
} catch {
  /* job search module missing — the jobsSearch handler reports a reload hint */
}
const LB_SECRETS = (typeof self !== "undefined" && self.__OF_SECRETS) || {};
const PROVIDERS = (typeof self !== "undefined" && self.__OF && self.__OF.providers) || {
  PROVIDERS: {},
  DEFAULT_PROVIDER: "mercury",
  detectProvider: () => "custom",
  defaultConfig: () => ({ baseUrl: "", apiKey: "", model: "" }),
  alternatesFor: () => [],
  liveModelsFor: (id, ids) => ids || [],
};
const JOB_SEARCH = (typeof self !== "undefined" && self.__OF && self.__OF.jobSearch) || null;

const DEFAULT_PROVIDER = LB_SECRETS.provider || PROVIDERS.DEFAULT_PROVIDER || "mercury";
const MERCURY_CFG = PROVIDERS.defaultConfig("mercury", LB_SECRETS);
const CLINE_CFG = PROVIDERS.defaultConfig("cline", LB_SECRETS);
const DEFAULT_CONFIGS = { mercury: MERCURY_CFG, cline: CLINE_CFG };
// Every registry provider gets a default config, so a key saved for a provider
// that was added later (Groq) is never dropped by a merge.
for (const id of Object.keys(PROVIDERS.PROVIDERS || {})) {
  if (!DEFAULT_CONFIGS[id]) DEFAULT_CONFIGS[id] = PROVIDERS.defaultConfig(id, LB_SECRETS);
}

const DEFAULTS = {
  provider: DEFAULT_PROVIDER,
  baseUrl: LB_SECRETS.baseUrl || (providerDefault(DEFAULT_PROVIDER).baseUrl || MERCURY_CFG.baseUrl),
  model: LB_SECRETS.model || (providerDefault(DEFAULT_PROVIDER).model || MERCURY_CFG.model),
  apiKey: LB_SECRETS.apiKey || (providerDefault(DEFAULT_PROVIDER).apiKey || ""),
  providerConfigs: DEFAULT_CONFIGS,
  aiAnswersEnabled: true,
  // Mercury is a paid API; the Cline ":free" filter is per-provider, not a
  // global requirement anymore.
  allowNonFree: DEFAULT_PROVIDER !== "cline",
};

function providerDefault(id) {
  return DEFAULT_CONFIGS[id] || { baseUrl: "", apiKey: "", model: "" };
}

// In-memory tab fill reports (service-worker lifetime is fine for panel polling)
const state = { fillReports: new Map() };

function mergeConfigs(...sets) {
  const out = {};
  for (const set of sets) {
    if (!set) continue;
    for (const id of Object.keys(set)) {
      out[id] = Object.assign({}, out[id] || {}, set[id] || {});
    }
  }
  return out;
}

// Rotate keys this local build used to ship. Only an exact match of a retired
// pre-wired key is replaced; a key the user typed is never touched.
function isRetiredKey(key) {
  const retired = Array.isArray(LB_SECRETS.retiredKeys) ? LB_SECRETS.retiredKeys : [];
  return !!key && retired.indexOf(String(key)) !== -1;
}

function rotateRetiredKeys(configs) {
  let changed = false;
  for (const id of Object.keys(configs)) {
    const c = configs[id];
    if (!c || !isRetiredKey(c.apiKey)) continue;
    const fresh = providerDefault(id).apiKey;
    if (fresh && fresh !== c.apiKey) {
      c.apiKey = fresh;
      changed = true;
    }
  }
  return changed;
}

async function cfg() {
  const got = await new Promise((r) => chrome.storage.local.get(["settings"], (v) => r(v || {})));
  let stored = got.settings || {};

  // Migration from the single-provider builds: keep the old key/model under the
  // provider its base URL points at, then make Mercury the active default.
  if (!stored.provider) {
    const oldBase = String(stored.baseUrl || "");
    const detected = PROVIDERS.detectProvider(oldBase);
    const configs = mergeConfigs(DEFAULT_CONFIGS);
    if (detected === "cline" || (!detected && oldBase)) {
      configs.cline = {
        baseUrl: oldBase || configs.cline.baseUrl,
        apiKey: stored.apiKey || configs.cline.apiKey,
        model: stored.model || configs.cline.model,
      };
    } else if (configs[detected]) {
      configs[detected] = {
        baseUrl: oldBase || configs[detected].baseUrl,
        apiKey: stored.apiKey || configs[detected].apiKey,
        model: stored.model || configs[detected].model,
      };
    }
    stored = Object.assign({}, stored, {
      provider: DEFAULTS.provider,
      baseUrl: DEFAULTS.baseUrl,
      model: DEFAULTS.model,
      apiKey: DEFAULTS.apiKey,
      providerConfigs: configs,
      allowNonFree: DEFAULTS.allowNonFree,
    });
    await new Promise((r) => chrome.storage.local.set({ settings: stored }, r));
  }

  const configs = mergeConfigs(DEFAULT_CONFIGS, stored.providerConfigs);

  // One-time rotation of retired pre-wired keys: cfg() is the single read path
  // for every caller, so swapping here also updates what Options shows. The
  // flattened active-provider fields are kept in sync and persisted once.
  if (rotateRetiredKeys(configs) || isRetiredKey(stored.apiKey)) {
    stored.providerConfigs = configs;
    if (isRetiredKey(stored.apiKey)) {
      const current = configs[stored.provider || DEFAULTS.provider];
      if (current && current.apiKey) stored.apiKey = current.apiKey;
    }
    await new Promise((r) => chrome.storage.local.set({ settings: stored }, r));
  }

  // Make sure the active provider has a usable key/base/model even when the
  // user only saved a provider switch.
  const active = configs[stored.provider];
  if (active) {
    if (!stored.baseUrl) stored.baseUrl = active.baseUrl;
    if (!stored.apiKey) stored.apiKey = active.apiKey;
    if (!stored.model) stored.model = active.model;
  }
  return Object.assign({}, DEFAULTS, stored, { providerConfigs: configs });
}

async function callLLMOnce(messages, opts = {}) {
  try {
    return await callLLMOnceRaw(messages, opts);
  } catch (e) {
    // Reasoning models can spend the entire completion budget before writing
    // any content (finish_reason "length", empty message). Retry once with a
    // larger budget and low reasoning effort instead of failing the turn.
    if (e && e.code === "EMPTY_CONTENT") {
      const budget = Math.max(2048, Math.round((Number(opts.maxTokens) || 900) * 2));
      await new Promise((r) => setTimeout(r, 400));
      return callLLMOnceRaw(messages, Object.assign({}, opts, {
        maxTokens: budget,
        reasoningEffort: "low",
      }));
    }
    // Providers occasionally return a fast 502/503 ("server had an error") for a
    // request that succeeds on a second try. Retry the SAME model once before the
    // provider-level fallback ladder; never cross providers here.
    const msg = String((e && e.message) || e);
    if (!/HTTP 5\d\d|server had an error|bad gateway|service unavailable|gateway timeout/i.test(msg)) throw e;
    await new Promise((r) => setTimeout(r, 700));
    return callLLMOnceRaw(messages, opts);
  }
}

async function callLLMOnceRaw(messages, opts = {}) {
  const c = await cfg();
  const base = String(opts.baseUrl || c.baseUrl || "").replace(/\/+$/, "");
  const key = opts.apiKey != null && String(opts.apiKey).trim() ? String(opts.apiKey).trim() : c.apiKey;
  const model = opts.model || c.model;
  if (!key) throw new Error("No API key. Open OpenFill options and add your key.");
  if (!model) throw new Error("No model configured.");
  const provider = opts.provider || PROVIDERS.detectProvider(opts.baseUrl || c.baseUrl || base);
  const desiredMs = Math.max(5000, opts.timeoutMs || 45000);
  const controller = new AbortController();
  const to = setTimeout(() => controller.abort(), desiredMs);
  try {
    const resp = await fetch(base + "/chat/completions", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + key },
      body: JSON.stringify(PROVIDERS.chatBody(provider, model, messages, opts)),
      signal: controller.signal,
    });
    const text = await resp.text();
    let j = null;
    try {
      j = JSON.parse(text);
    } catch (e) {
      throw new Error("Bad HTTP " + resp.status + ": " + text.slice(0, 220));
    }
    // Some gateways (e.g. Cline's) wrap the standard shape in { data: {...} }
    const inner = j && j.data ? j.data : j;
    const choice = inner && inner.choices && inner.choices[0];
    if (j && j.error) throw new Error((j.error.message ? (j.error.message + "") : JSON.stringify(j.error)).slice(0, 250));
    // Inception Labs uses {"message":[...]} for validation errors.
    if (!choice && j && j.message) throw new Error("HTTP " + resp.status + " :: " + JSON.stringify(j.message).slice(0, 250));
    if (resp.ok && choice) {
      const m = choice.message || {};
      const finish = String(choice.finish_reason || "");
      const raw = m.content != null ? String(m.content) : "";
      // A length-truncated reply is not usable even when partial reasoning text
      // is present; retry it instead of feeding half a thought to the caller.
      const content = raw.trim() ? raw : (finish === "length" ? "" : (m.reasoning || ""));
      if (!String(content || "").trim()) {
        const where = provider + "/" + model + (finish ? ", finish_reason=" + finish : "");
        const err = new Error(
          finish === "length"
            ? "the model ran out of tokens before writing a reply (" + where + ")"
            : "empty response content (model returned nothing; " + where + ")"
        );
        err.code = "EMPTY_CONTENT";
        err.finishReason = finish;
        err.provider = provider;
        err.model = model;
        throw err;
      }
      return { content: String(content || ""), usage: inner.usage || null };
    }
    throw new Error("HTTP " + resp.status + (inner && inner.error ? " :: " + ((inner.error.message || "") + "").slice(0, 200) : text.slice(0, 150)));
  } catch (e) {
    if (e && e.name === "AbortError") throw new Error("timed out after " + Math.round(desiredMs / 1000) + "s — model too slow");
    throw e;
  } finally {
    clearTimeout(to);
  }
}

// Fill-time AI answers use the saved model with no per-call ladder. During a
// Cline gateway outage that would silently produce zero answers, so retry the
// verified :free models before giving up. Mercury has a single chat model, so
// its fallback list is empty (never send a Cline id to Inception).
const RETRYABLE_LLM = /empty response content|ran out of tokens|timed out|failed to fetch|fetch failed|network|inference request|not found|rate limit|429/i;

async function callLLM(messages, opts = {}) {
  try {
    return await callLLMOnce(messages, opts);
  } catch (e) {
    const msg = String((e && e.message) || e);
    if (opts.model || opts.noFallback || !RETRYABLE_LLM.test(msg)) throw e;
    const c = await cfg();
    const provider = opts.provider || PROVIDERS.detectProvider(opts.baseUrl || c.baseUrl);
    const saved = opts.model || c.model;
    const fallbacks = PROVIDERS.alternatesFor(provider, saved, []);
    for (const m of fallbacks) {
      if (m === saved) continue;
      try {
        return await callLLMOnce(
          messages,
          Object.assign({}, opts, { model: m, timeoutMs: Math.min(Number(opts.timeoutMs) || 30000, 30000) })
        );
      } catch (e2) {
        if (!RETRYABLE_LLM.test(String((e2 && e2.message) || e2))) throw e2;
      }
    }
    throw e;
  }
}

async function listModels(baseUrl, apiKey) {
  const c = await cfg();
  const base = String(baseUrl || c.baseUrl || "").replace(/\/+$/, "");
  const key = apiKey != null && String(apiKey).trim() ? String(apiKey).trim() : c.apiKey;
  const resp = await fetch(base + "/models", {
    headers: key ? { Authorization: "Bearer " + key } : {},
  });
  const text = await resp.text();
  let j = null;
  try { j = JSON.parse(text); } catch {}
  if (!resp.ok) {
    const detail = j && (j.error || j.message) ? JSON.stringify(j.error || j.message) : text.slice(0, 160);
    throw new Error("HTTP " + resp.status + " fetching model list :: " + detail.slice(0, 220));
  }
  if (!j) throw new Error("Model list was not JSON: " + text.slice(0, 160));
  const models = (j && (j.data || j.models)) || [];
  return models.map((m) => m.id || m.name).filter(Boolean);
}

/* ---------- message routing ---------- */

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  (async () => {
    switch (msg && msg.type) {
      case "llmChat": {
        try {
          const r = await callLLM(msg.messages, msg);
          sendResponse({ ok: true, content: r.content });
        } catch (e) {
          sendResponse({ ok: false, error: String(e.message || e).slice(0, 400) });
        }
        return true;
      }
      case "llmModels": {
        try {
          const c = await cfg();
          const baseUrl = msg.baseUrl || c.baseUrl;
          const apiKey = msg.apiKey != null && String(msg.apiKey).trim() ? String(msg.apiKey).trim() : c.apiKey;
          const provider = msg.provider || PROVIDERS.detectProvider(baseUrl);
          const ids = await listModels(baseUrl, apiKey);
          const chat = PROVIDERS.liveModelsFor(provider, ids);
          const free = provider === "cline" ? ids.filter((id) => /:free$/i.test(id)) : [];
          sendResponse({
            ok: true,
            provider,
            models: provider === "cline" ? ids : chat,
            chat,
            free,
            allowNonFree: provider !== "cline",
          });
        } catch (e) {
          sendResponse({ ok: false, error: String(e.message || e).slice(0, 300) });
        }
        return true;
      }
      case "llmPing": {
        try {
          const r = await callLLM(
            [{ role: "user", content: 'Reply with exactly: PONG' }],
            { temperature: 0, maxTokens: 256 }
          );
          sendResponse({ ok: true, reply: (r.content || "").trim().slice(0, 40), usage: r.usage });
        } catch (e) {
          sendResponse({ ok: false, error: String(e.message || e).slice(0, 400) });
        }
        return true;
      }
      case "jobsSearch": {
        try {
          if (!JOB_SEARCH) throw new Error("Job search module missing — reload the extension (chrome://extensions ↻).");
          const out = await JOB_SEARCH.searchAll(msg.prefs || {});
          sendResponse(Object.assign({ ok: true }, out));
        } catch (e) {
          sendResponse({ ok: false, error: String(e.message || e).slice(0, 400) });
        }
        return true;
      }
      case "getResumeFile": {
        const got = await new Promise((r) => chrome.storage.local.get(["resumeFiles"], (v) => r(v || {})));
        const f = (got.resumeFiles || {})[msg.id];
        if (!f) return sendResponse({ ok: false });
        sendResponse({ ok: true, data: f.data, name: f.name, type: f.type });
        return true;
      }
      case "pickResumeFile": {
        // Newest stored file, preferring resumes over cover letters — this is
        // the ONE file auto-attached to application upload inputs.
        const got = await new Promise((r) => chrome.storage.local.get(["resumeFiles"], (v) => r(v || {})));
        const list = Object.entries(got.resumeFiles || {})
          .map(([id, f]) => ({ id, name: f.name, type: f.type, savedAt: f.savedAt }))
          .sort((a, b) => (b.savedAt || "").localeCompare(a.savedAt || ""));
        const pick = list.find((f) => !/\bcover\b/i.test(f.name || "")) || list[0];
        if (!pick) return sendResponse({ ok: false });
        sendResponse({ ok: true, id: pick.id, name: pick.name, type: pick.type });
        return true;
      }
      case "saveResumeFile": {
        const got = await new Promise((r) => chrome.storage.local.get(["resumeFiles"], (v) => r(v || {})));
        const files = got.resumeFiles || {};
        const id = "r_" + Date.now();
        files[id] = { name: msg.name, type: msg.type, data: msg.data, savedAt: new Date().toISOString() };
        // keep the newest 10 — cover letters and older resumes stay attachable
        const ids = Object.keys(files).sort((a, b) => (files[b].savedAt || "").localeCompare(files[a].savedAt || ""));
        const keep = new Set(ids.slice(0, 10));
        for (const k of Object.keys(files)) if (!keep.has(k)) delete files[k];
        await new Promise((r) => chrome.storage.local.set({ resumeFiles: files }, r));
        sendResponse({ ok: true, id });
        return true;
      }
      case "getSettings": {
        sendResponse(await cfg());
        return true;
      }
      case "saveSettings": {
        const prev = await new Promise((r) => chrome.storage.local.get(["settings"], (v) => r(v || {})));
        const next = Object.assign({}, prev.settings || {}, msg.settings || {});
        next.providerConfigs = mergeConfigs(DEFAULT_CONFIGS, prev.settings && prev.settings.providerConfigs, msg.settings && msg.settings.providerConfigs);
        await new Promise((r) => chrome.storage.local.set({ settings: next }, r));
        sendResponse({ ok: true });
        return true;
      }
      case "openPage": {
        const page = msg.page === "dashboard.html" ? "dashboard.html" : "options.html";
        chrome.tabs.create({ url: chrome.runtime.getURL(page) }, () => void chrome.runtime.lastError);
        sendResponse({ ok: true });
        return true;
      }
      case "getFillReports": {
        sendResponse({ ok: true, reports: (state.fillReports.get(sender.tab ? sender.tab.id : -1) || []) });
        return true;
      }
      case "reportFill": {
        const tabId = sender.tab ? sender.tab.id : -1;
        const arr = state.fillReports.get(tabId) || [];
        arr.push({ at: Date.now(), frame: msg.frame, report: msg.report, provider: msg.provider });
        state.fillReports.set(tabId, arr.slice(-8));
        sendResponse({ ok: true });
        return true;
      }
      case "broadcastFill": {
        if (sender.tab) {
          try {
            chrome.tabs.sendMessage(sender.tab.id, { type: "fill" });
          } catch {}
        }
        sendResponse({ ok: true });
        return true;
      }
      case "broadcastFillAI": {
        if (sender.tab) {
          try {
            chrome.tabs.sendMessage(sender.tab.id, { type: "fillAI" });
          } catch {}
        }
        sendResponse({ ok: true });
        return true;
      }
      default:
        sendResponse({ ok: false, error: "unknown-message" });
        return true;
    }
  })();
  return true; // async sendResponse
});

/* ---------- context menu: track job ---------- */

chrome.runtime.onInstalled.addListener((details) => {
  // Seed locally-stored settings with the pre-wired key so the popup/connection
  // status reflect it immediately; user-saved settings always win afterwards.
  chrome.storage.local.get("settings", ({ settings }) => {
    const s = settings || {};
    if (!s.apiKey && LB_SECRETS.apiKey) {
      chrome.storage.local.set({
        settings: Object.assign({}, DEFAULTS, s, {
          apiKey: LB_SECRETS.apiKey,
          baseUrl: s.baseUrl || LB_SECRETS.baseUrl || DEFAULTS.baseUrl,
          model: s.model || LB_SECRETS.model || DEFAULTS.model,
        }),
      });
    }
  });
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({ id: "of-track", title: "Track this job in OpenFill", contexts: ["link"], documentUrlPatterns: ["http://*/*", "https://*/*"] });
    chrome.contextMenus.create({ id: "of-fill", title: "Autofill with OpenFill", contexts: ["all"], documentUrlPatterns: ["http://*/*", "https://*/*"] });
  });
  try {
    updateBadge();
  } catch {}
  // A fresh install should show what OpenFill does before asking for anything.
  // The demo is a packaged extension page, so this needs no server or network.
  if (details && details.reason === "install") {
    chrome.tabs.create({ url: chrome.runtime.getURL("demo.html?welcome=1") }, () => void chrome.runtime.lastError);
  }
});

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  if (!tab) return;
  if (info.menuItemId === "of-track") {
    await inject(tab);
    try {
      await chrome.tabs.sendMessage(tab.id, { type: "track" });
    } catch {}
  } else if (info.menuItemId === "of-fill") {
    await inject(tab);
    try {
      await chrome.tabs.sendMessage(tab.id, { type: "fill" });
    } catch {}
  }
});

async function inject(tab) {
  if (!tab || !/^https?:/.test(tab.url || "")) return;
  try {
    await chrome.scripting.executeScript({
      target: { tabId: tab.id, allFrames: true },
      files: ["src/util.js", "src/config.js", "src/sites.js", "src/llm.js", "src/parser.js", "src/matcher.js", "src/filler.js", "src/historyFill.js", "src/siteMemory.js", "src/tracker.js", "src/panel.js", "src/content.js"],
    });
  } catch {}
}

/* ---------- keyboard command ---------- */

chrome.commands.onCommand.addListener(async (cmd) => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (cmd === "trigger-autofill" || true) {
    await inject(tab);
    try {
      await chrome.tabs.sendMessage(tab.id, { type: cmd === "trigger-autofill" ? "fill" : "fill" });
    } catch {}
  }
});

/* ---------- badge ---------- */

async function updateBadge() {
  const c = await cfg();
  try {
    await chrome.action.setBadgeText({ text: c.apiKey ? "" : "!" });
    await chrome.action.setBadgeBackgroundColor({ color: "#f59e0b" });
  } catch {}
}

chrome.runtime.onConnect && void 0; // noop placeholder to keep linters quiet
 
