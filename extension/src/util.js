/* OpenFill — shared DOM/storage utilities (content scripts).
 * Namespaced under window.__OF so manifest-injected classic scripts compose cleanly. */
(function () {
  "use strict";
  if (window.__OF && window.__OF.util) return; // re-injection guard

  const util = {};

  // ---- small helpers -------------------------------------------------------
  util.byId = (id, doc) => (doc || document).getElementById(id);
  util.qs = (sel, el) => (el || document).querySelector(sel);
  util.qsa = (sel, el) => Array.from((el || document).querySelectorAll(sel));
  util.le = (tag, cls, text) => {
    const el = document.createElement(tag);
    if (cls) el.className = cls;
    if (text != null) el.textContent = text;
    return el;
  };
  util.esc = (s) =>
    String(s == null ? "" : s).replace(/[&<>"']/g, (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])
    );
  util.debounce = (fn, ms) => {
    let t = null;
    return (...a) => {
      clearTimeout(t);
      t = setTimeout(() => fn(...a), ms);
    };
  };

  // ---- text normalization ----------------------------------------------------
  // Collapses width/formatting noise so label matching survives smart punctuation,
  // nbsp, multiple spaces, etc. (Same *category* of trick ATS vendors need;
  // implementation is our own.)
  util.norm = (s) => {
    if (s == null) return "";
    return String(s)
      .toLowerCase()
      .normalize("NFKD")
      .replace(/[\u2018\u2019\u201b\u02bc`]/g, "'")
      .replace(/[\u2013\u2014\u2212\u2012]/g, "-")
      .replace(/\s+/g, " ")
      .replace(/[^\w /-]/g, "")
      .trim();
  };

  util.similarLabel = (a, b) => util.norm(a) === util.norm(b);

  // ---- storage ---------------------------------------------------------------
  const LOCAL = () => (typeof chrome !== "undefined" ? chrome.storage.local : null);
  util.get = (keys) =>
    new Promise((res) => LOCAL().get(keys, (v) => res(v || {})));
  util.set = (obj) => new Promise((res) => LOCAL().set(obj, () => res()));
  util.remove = (keys) => new Promise((res) => LOCAL().remove(keys, () => res()));

  // ---- runtime messaging (falls back silently when SW is asleep) -------------
  util.send = (msg) =>
    new Promise((res) => {
      try {
        chrome.runtime.sendMessage(msg, (r) => {
          void chrome.runtime.lastError;
          res(r || null);
        });
      } catch {
        res(null);
      }
    });

  // ---- provider URL pattern matching -----------------------------------------
  // Minimal glob: * -> any chars, ? -> any single char. Own implementation.
  util.globToRe = (pat) => {
    const out = [];
    for (let i = 0; i < pat.length; i++) {
      const c = pat[i];
      if (c === "*") out.push("[^]*"); // any
      else if (c === "?") out.push("[^]");
      else out.push(c.replace(/[.+^${}()|[\]\\]/g, "\\$&"));
    }
    return new RegExp("^" + out.join("") + "$", "i");
  };

  util.matchUrl = (url, patterns) => {
    for (const p of patterns) {
      const re = util.globToRe(p);
      if (re.test(url)) return true;
    }
    return false;
  };

  // Wait for an element or predicate
  util.waitFor = (test, timeout = 4000, step = 120) =>
    new Promise((res) => {
      const t0 = performance.now();
      const tick = () => {
        let v = null;
        try {
          v = test();
        } catch {}
        if (v) return res(v);
        if (performance.now() - t0 > timeout) return res(null);
        setTimeout(tick, step);
      };
      tick();
    });

  util.sha = async (s) => {
    if (crypto.subtle) {
      const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
      return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
    }
    return String(s.length);
  };

  window.__OF = window.__OF || {};
  window.__OF.util = util;
})();
