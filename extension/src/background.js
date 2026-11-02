/* OpenFill — service worker: BYOK LLM proxy, context menu, command routing.
 * The user's API key stays in chrome.storage.local and is sent ONLY to the
 * base URL the user configures. */
"use strict";

// Local pre-wired key (src/secrets.js, gitignored). Optional — normal BYOK flow
// via the options page still takes precedence once the user saves settings.
// NOTE: importScripts resolves relative to this SW script's URL (/src/), so the
// correct relative target is "secrets.js", not "src/secrets.js".
try {
  importScripts("secrets.js");
} catch {
  /* secrets.js not present (public build) — first-run setup via options page */
}
const LB_SECRETS = (typeof self !== "undefined" && self.__OF_SECRETS) || {};

const DEFAULTS = {
  baseUrl: LB_SECRETS.baseUrl || "https://api.cline.bot/api/v1",
  model: LB_SECRETS.model || "nvidia/nemotron-3.5-super-vl:free",
  apiKey: LB_SECRETS.apiKey || "",
  aiAnswersEnabled: true,
  allowNonFree: false,
};

// In-memory tab fill reports (service-worker lifetime is fine for panel polling)
const state = { fillReports: new Map() };

async function cfg() {
  const got = await new Promise((r) => chrome.storage.local.get(["settings"], (v) => r(v || {})));
  return Object.assign({}, DEFAULTS, (got.settings || {}));
}

async function callLLMOnce(messages, opts = {}) {
  const c = await cfg();
  const base = (c.baseUrl || "").replace(/\/+$/, "");
  if (!c.apiKey) throw new Error("No API key. Open OpenFill options and add your key.");
  if (!c.model) throw new Error("No model configured.");
  const desiredMs = Math.max(5000, opts.timeoutMs || 45000);
  const controller = new AbortController();
  const to = setTimeout(() => controller.abort(), desiredMs);
  try {
    const resp = await fetch(base + "/chat/completions", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + c.apiKey },
      body: JSON.stringify({
        model: opts.model || c.model,
        messages,
        temperature: opts.temperature ?? 0.2,
        max_tokens: opts.maxTokens ?? 900,
      }),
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
    if (j && j.error) throw new Error((j.error.message ? (j.error.message + "") : JSON.stringify(j.error)).slice(0, 250));
    const choice = inner && inner.choices && inner.choices[0];
    if (resp.ok && choice) {
      const m = choice.message || {};
      const content = m.content != null && String(m.content).trim() ? m.content : (m.reasoning || "");
      if (!String(content || "").trim()) throw new Error("empty response content (model returned nothing)");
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
// gateway outage that would silently produce zero answers, so retry the
// verified :free models before giving up. Mapping passes noFallback (it runs
// its own ladder) and explicit-model calls are left alone.
const ANSWER_FALLBACKS = [
  "nvidia/nemotron-3-ultra-550b-a55b:free",
  "cohere/north-mini-code:free",
  "nvidia/nemotron-3.5-super-vl:free",
];
const RETRYABLE_LLM = /empty response content|timed out|failed to fetch|fetch failed|network|inference request|not found/i;

async function callLLM(messages, opts = {}) {
  try {
    return await callLLMOnce(messages, opts);
  } catch (e) {
    const msg = String((e && e.message) || e);
    if (opts.model || opts.noFallback || !RETRYABLE_LLM.test(msg)) throw e;
    const saved = (await cfg()).model;
    for (const m of ANSWER_FALLBACKS) {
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

async function listModels() {
  const c = await cfg();
  const base = (c.baseUrl || "").replace(/\/+$/, "");
  const resp = await fetch(base + "/models", {
    headers: c.apiKey ? { Authorization: "Bearer " + c.apiKey } : {},
  });
  if (!resp.ok) throw new Error("HTTP " + resp.status + " fetching model list");
  const j = await resp.json();
  const models = (j && (j.data || j.models)) || [];
  return models.map((m) => m.id).filter(Boolean);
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
          const ids = await listModels();
          const c = await cfg();
          const free = ids.filter((id) => id.endsWith(":free"));
          sendResponse({ ok: true, models: ids, free, allowNonFree: !!c.allowNonFree });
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
        const { settings } = msg;
        await new Promise((r) => chrome.storage.local.set({ settings }, r));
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

chrome.runtime.onInstalled.addListener(() => {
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
      files: ["src/util.js", "src/config.js", "src/sites.js", "src/llm.js", "src/parser.js", "src/matcher.js", "src/filler.js", "src/tracker.js", "src/content.js"],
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
 
