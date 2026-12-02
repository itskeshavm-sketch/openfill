/* OpenFill — provider registry (no secrets here).
 *
 * The extension supports three OpenAI-compatible providers and keeps their
 * model lists separate: Cline ids must never be sent to Inception Labs or
 * Groq, and Mercury ids must never be sent to the Cline gateway. Every
 * provider has its own key, base URL and model.
 *
 * Shared by:
 *   - the options page  (window.__OF.providers)
 *   - the service worker (importScripts)
 *   - Node tests        (require)
 */
(function (global) {
  "use strict";

  const PROVIDERS = {
    mercury: {
      id: "mercury",
      label: "Mercury 3 (Inception Labs) — fast, recommended",
      short: "Mercury",
      baseUrl: "https://api.inceptionlabs.ai/v1",
      model: "mercury-3",
      // Only chat-capable ids. `mercury-decide` is a decision model and rejects
      // /chat/completions, so it must never be used as a chat fallback.
      models: ["mercury-3"],
      freeOnly: false,
      keyHint: "sk_… from platform.inceptionlabs.ai",
    },
    cline: {
      id: "cline",
      label: "Cline gateway — free models",
      short: "Cline",
      baseUrl: "https://api.cline.bot/api/v1",
      model: "nvidia/nemotron-3.5-super-vl:free",
      // Verified live in Nov 2026. The gateway advertises more ids than its
      // upstream can serve; these are the ones that actually answer.
      models: [
        "nvidia/nemotron-3.5-super-vl:free",
        "cohere/north-mini-code:free",
        "nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free",
        "nvidia/nemotron-3-ultra-550b-a55b:free",
      ],
      freeOnly: true,
      fallbacks: 4,
      keyHint: "sk_… from cline.bot",
    },
    groq: {
      id: "groq",
      label: "Groq (GPT-OSS / Llama) — fast, free tier",
      short: "Groq",
      baseUrl: "https://api.groq.com/openai/v1",
      // gpt-oss-120b is Groq's featured production model and answers the
      // mapping prompt with valid JSON. The smaller 20b is the cheap fallback.
      model: "openai/gpt-oss-120b",
      models: [
        "openai/gpt-oss-120b",
        "openai/gpt-oss-20b",
        "qwen/qwen3.8-27b",
      ],
      freeOnly: false,
      fallbacks: 2,
      keyHint: "gsk_… from console.groq.com/keys",
    },
  };

  const DEFAULT_PROVIDER = "mercury";

  function detectProvider(baseUrl) {
    const b = String(baseUrl || "").toLowerCase();
    if (b.indexOf("inceptionlabs") !== -1) return "mercury";
    if (b.indexOf("cline.bot") !== -1) return "cline";
    if (b.indexOf("groq.com") !== -1) return "groq";
    return "custom";
  }

  function get(id) {
    return PROVIDERS[id] || null;
  }

  function defaultConfig(id, secrets) {
    const p = get(id);
    const s = (secrets && secrets.providers && secrets.providers[id]) || {};
    return {
      baseUrl: s.baseUrl || (p && p.baseUrl) || "",
      apiKey: s.apiKey || (secrets && id === DEFAULT_PROVIDER ? secrets.apiKey : "") || "",
      model: s.model || (p && p.model) || "",
    };
  }

  // Chat-capable live models for a provider. The Cline gateway advertises ids
  // its own upstream cannot serve, so callers should put the curated list
  // first; Mercury's `/models` also lists `mercury-decide`, which is not chat.
  // Groq's `/models` mixes in speech, TTS, embedding and guard models that
  // reject /chat/completions, so those are filtered out.
  function liveModelsFor(id, ids) {
    const list = Array.isArray(ids) ? ids.filter(Boolean) : [];
    if (id === "mercury") return list.filter((m) => !/decide/i.test(m));
    if (id === "cline") return list.filter((m) => /:free$/i.test(m));
    if (id === "groq") {
      return list.filter((m) => !/whisper|orpheus|prompt-guard|guard|tts|embed|moderation/i.test(m));
    }
    return list;
  }

  // Chat-completions request body. Groq counts hidden reasoning tokens against
  // the completion budget, so its cap is `max_completion_tokens` and gpt-oss
  // gets a low reasoning effort; a small `max_tokens` can be spent entirely on
  // reasoning and return empty content. Other providers keep `max_tokens`.
  function chatBody(provider, model, messages, opts = {}) {
    const body = {
      model,
      messages,
      temperature: opts.temperature ?? 0.2,
    };
    const budget = opts.maxTokens ?? 900;
    if (provider === "groq") {
      body.max_completion_tokens = budget;
      if (/gpt-oss/i.test(String(model || ""))) {
        body.reasoning_effort = opts.reasoningEffort || "low";
      }
    } else {
      body.max_tokens = budget;
    }
    return body;
  }

  // Fallback order for mapping/answers. Mercury has one chat model; Cline gets
  // the verified list plus any extra live free ids. The saved model is removed
  // because mapCore already tries it first.
  function alternatesFor(id, savedModel, liveIds) {
    const p = get(id);
    if (!p) return [];
    const live = liveModelsFor(id, liveIds);
    const out = [];
    const add = (m) => {
      if (m && m !== savedModel && out.indexOf(m) === -1) out.push(m);
    };
    (p.models || []).forEach(add);
    live.forEach(add);
    const cap = typeof p.fallbacks === "number" ? p.fallbacks : 1;
    return out.slice(0, cap);
  }

  const api = {
    PROVIDERS,
    DEFAULT_PROVIDER,
    detectProvider,
    get,
    defaultConfig,
    liveModelsFor,
    chatBody,
    alternatesFor,
  };

  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else {
    const w = global && global.__OF ? global.__OF : (global.__OF = {});
    w.providers = api;
  }
})(typeof self !== "undefined" ? self : globalThis);
