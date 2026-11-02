/* OpenFill — provider registry (no secrets here).
 *
 * The extension supports two OpenAI-compatible providers and keeps their
 * model lists separate: Cline ids must never be sent to Inception Labs, and
 * Mercury ids must never be sent to the Cline gateway.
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
      keyHint: "sk_… from cline.bot",
    },
  };

  const DEFAULT_PROVIDER = "mercury";

  function detectProvider(baseUrl) {
    const b = String(baseUrl || "").toLowerCase();
    if (b.indexOf("inceptionlabs") !== -1) return "mercury";
    if (b.indexOf("cline.bot") !== -1) return "cline";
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
  function liveModelsFor(id, ids) {
    const list = Array.isArray(ids) ? ids.filter(Boolean) : [];
    if (id === "mercury") return list.filter((m) => !/decide/i.test(m));
    if (id === "cline") return list.filter((m) => /:free$/i.test(m));
    return list;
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
    return out.slice(0, id === "cline" ? 4 : 1);
  }

  const api = {
    PROVIDERS,
    DEFAULT_PROVIDER,
    detectProvider,
    get,
    defaultConfig,
    liveModelsFor,
    alternatesFor,
  };

  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else {
    const w = global && global.__OF ? global.__OF : (global.__OF = {});
    w.providers = api;
  }
})(typeof self !== "undefined" ? self : globalThis);
