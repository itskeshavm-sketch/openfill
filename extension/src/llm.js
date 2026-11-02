/* OpenFill — content-side LLM client. All HTTP goes through the service worker,
 * so the user's key never touches page context. */
(function () {
  "use strict";
  if (window.__OF && window.__OF.llm) return;

  const llm = {
    chat(messages, opts = {}) {
      return new Promise((resolve) => {
        try {
          chrome.runtime.sendMessage(
            {
              type: "llmChat",
              messages,
              temperature: opts.temperature,
              maxTokens: opts.maxTokens,
            },
            (r) => {
              void chrome.runtime.lastError;
              resolve(r ? r.content : null, r ? r.error : "no-response");
            }
          );
        } catch (e) {
          resolve(null);
        }
      });
    },
    ping() {
      return new Promise((resolve) => {
        chrome.runtime.sendMessage({ type: "llmPing" }, (r) => {
          void chrome.runtime.lastError;
          resolve(r || { ok: false });
        });
      });
    },
    models() {
      return new Promise((resolve) => {
        chrome.runtime.sendMessage({ type: "llmModels" }, (r) => {
          void chrome.runtime.lastError;
          resolve(r || { ok: false });
        });
      });
    },
  };

  const w = window.__OF || (window.__OF = {});
  w.llm = llm;
})();
