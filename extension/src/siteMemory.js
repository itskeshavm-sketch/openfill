/* OpenFill — per-site correction memory.
 *
 * When the user fixes a field OpenFill filled, the panel can remember the
 * corrected value for this hostname. On the next visit the same field (matched
 * by its stable name/id, its label, or its selector) receives that value
 * instead of the profile default. Nothing leaves the browser.
 *
 * The pure helpers are exported for Node tests; the browser-only tracking code
 * attaches trusted input/change listeners and stores corrections under
 * chrome.storage.local -> siteMemory.
 */
(function (global) {
  "use strict";
  // Injected a second time (context menu / keyboard command) — keep the live
  // instance so pending corrections and trusted listeners are not reset.
  if (global.__OF && global.__OF.siteMemory) return;

  const STORAGE_KEY = "siteMemory";
  const VERSION = 1;
  const MAX_HOSTS = 80;
  const MAX_FIELDS = 250;

  // ---- small text/identity helpers -----------------------------------------
  function norm(s) {
    if (s == null) return "";
    return String(s)
      .toLowerCase()
      .normalize("NFKD")
      .replace(/[\u2018\u2019\u201b\u02bc`]/g, "'")
      .replace(/[\u2013\u2014\u2212\u2012]/g, "-")
      .replace(/\s+/g, " ")
      .replace(/[^\w /-]/g, "")
      .trim();
  }

  function hostKey(hostname) {
    return String(hostname || "")
      .trim()
      .toLowerCase()
      .replace(/^www\./, "")
      .replace(/\.$/, "");
  }

  function cssEscape(s) {
    return String(s || "").replace(/\\/g, "\\\\").replace(/"/g, '\\"');
  }

  function selectorFor(el) {
    if (!el || !el.tagName) return "";
    const tag = String(el.tagName || "").toLowerCase();
    const id = el.getAttribute && el.getAttribute("id");
    if (id) {
      if (/^[A-Za-z][\w-]*$/.test(id)) return "#" + id;
      return '[id="' + cssEscape(id) + '"]';
    }
    const name = el.getAttribute && el.getAttribute("name");
    if (name) return tag + '[name="' + cssEscape(name) + '"]';
    const parts = [];
    let node = el;
    for (let i = 0; node && node.nodeType === 1 && i < 5; i++) {
      let part = String(node.tagName || "").toLowerCase();
      const parent = node.parentElement;
      if (parent && parent.children) {
        const sibs = Array.prototype.filter.call(
          parent.children,
          (x) => x.tagName === node.tagName
        );
        if (sibs.length > 1) part += ":nth-of-type(" + (sibs.indexOf(node) + 1) + ")";
      }
      parts.unshift(part);
      if (part === "body" || part === "html") break;
      node = parent;
    }
    return parts.join(" > ");
  }

  // A field is addressed by the most stable identity the page gives us. The
  // label key is kept alongside it so a renamed name/id still finds the entry.
  function keyInfo(d, occ) {
    d = d || {};
    const label = norm(d.label);
    const name = norm(d.name);
    const id = norm(d.id);
    const ph = norm(d.placeholder);
    const n = Number(occ) > 0 ? Number(occ) : 0;
    const labelKey = label ? "label:" + label + (n ? "#" + n : "") : null;
    let key;
    if (name) key = "name:" + name;
    else if (id) key = "id:" + id;
    else if (labelKey) key = labelKey;
    else if (ph) key = "placeholder:" + ph + (n ? "#" + n : "");
    else key = "selector:" + selectorFor(d.el);
    return { key, labelKey, label, name, id, placeholder: ph };
  }

  function radioText(el) {
    if (!el) return "";
    const aria = el.getAttribute && el.getAttribute("aria-label");
    if (aria && aria.trim()) return aria.trim();
    let wrap = null;
    try {
      wrap = el.closest && el.closest("label");
    } catch {}
    if (wrap && wrap.textContent) return String(wrap.textContent).trim();
    return String(el.value || "").trim();
  }

  function snapshotOf(d) {
    if (!d || !d.el) return { value: "", optionValue: "" };
    if (d.kind === "select") {
      const o = d.el.options && d.el.options[d.el.selectedIndex];
      return {
        value: o ? String(o.textContent || "").trim() : "",
        optionValue: o ? String(o.value == null ? "" : o.value) : "",
      };
    }
    if (d.kind === "radio") {
      const checked = (d.radioOptions || []).map((r) => r && r.el).find((el) => el && el.checked);
      return checked
        ? { value: radioText(checked), optionValue: String(checked.value == null ? "" : checked.value) }
        : { value: "", optionValue: "" };
    }
    if (d.kind === "checkbox") {
      return {
        value: d.el.checked ? "yes" : "no",
        optionValue: d.el.checked ? "1" : "0",
      };
    }
    return { value: String(d.el.value == null ? "" : d.el.value), optionValue: "" };
  }

  function sameSnapshot(a, b) {
    a = a || { value: "", optionValue: "" };
    b = b || { value: "", optionValue: "" };
    return (
      String(a.optionValue || "") === String(b.optionValue || "") &&
      String(a.value == null ? "" : a.value).trim() === String(b.value == null ? "" : b.value).trim()
    );
  }

  function isBlank(d) {
    if (!d || !d.el) return false;
    if (d.kind === "checkbox") return true;
    if (d.kind === "radio") return !(d.radioOptions || []).some((r) => r && r.el && r.el.checked);
    if (d.kind === "select") {
      const o = d.el.options && d.el.options[d.el.selectedIndex];
      if (!o) return true;
      return !String(o.value || "").trim() || /^(select|choose|--)/i.test(String(o.textContent || "").trim());
    }
    if (d.kind === "file") return false;
    return !String(d.el.value == null ? "" : d.el.value).trim();
  }

  function catFor(d) {
    if (!d) return null;
    if (d.historyCat) return d.historyCat;
    if (d.memoryCat) return d.memoryCat;
    if (d.profileKey && /^custom_/.test(d.profileKey)) return "custom";
    if (d.profileKey && global && global.__OF && global.__OF.config) {
      const f = (global.__OF.config.PROFILE_FIELDS || []).find((x) => x.key === d.profileKey);
      if (f) return f.cat;
    }
    return null;
  }

  function cleanCustomLabel(label) {
    const cfg = global && global.__OF && global.__OF.config;
    if (cfg && typeof cfg.cleanCustomLabel === "function") return cfg.cleanCustomLabel(label);
    return String(label == null ? "" : label)
      .replace(/\s*\((?:not in profile|optional|required|if any|if applicable|if different)\)\s*$/i, "")
      .replace(/\s*\*\s*$/, "")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 80);
  }

  // Labels that must never become a reusable profile field. Consent and
  // account controls are not candidate facts; references/managers are about
  // other people; EEO and work authorization stay site-only.
  const CUSTOM_FIELD_BLOCK = /\b(?:consent|terms|privacy|agreement|acknowledg\w*|signature|captcha|recaptcha|password|username|login|sign\s*in|search|keyword|filter|sort|newsletter|subscribe|reference|referrer|manager|supervisor|emergency\s+contact|hiring\s+manager|recruiter|gender|sex|ethnicity|race|veteran|disability|sponsor\w*|work\s+authoriz\w*|authorized\s+to\s+work|work\s+permit|visa|cover\s+letter)\b/i;

  const CUSTOM_KINDS = new Set(["text", "textarea", "email", "tel", "url", "number", "select", "radio"]);

  function customEligible(d) {
    if (!d || !d.label) return false;
    if (!CUSTOM_KINDS.has(d.kind)) return false;
    if (d.manualHint === "person-specific") return false;
    if (d.historyBlocked) return false;
    if (d.profileKey) return false;
    const label = cleanCustomLabel(d.label);
    if (label.length < 2) return false;
    if (CUSTOM_FIELD_BLOCK.test(label)) return false;
    return true;
  }

  function customDefFor(profile, key) {
    if (!key || !/^custom_/.test(key)) return null;
    const list = profile && Array.isArray(profile.customFields) ? profile.customFields : [];
    for (const f of list) {
      if (f && f.key === key) {
        return {
          key,
          label: cleanCustomLabel(f.label) || key,
          cat: f.cat || "custom",
          type: f.type || "text",
          custom: true,
        };
      }
    }
    return null;
  }

  function customKeyFor(label, profile) {
    const cfg = global && global.__OF && global.__OF.config;
    if (cfg && typeof cfg.customFieldKey === "function") return cfg.customFieldKey(label, profile);
    const clean = cleanCustomLabel(label);
    const n = norm(clean);
    if (!n) return "";
    const list = profile && Array.isArray(profile.customFields) ? profile.customFields : [];
    for (const f of list) if (f && norm(f.label) === n) return f.key;
    const taken = new Set(((cfg && cfg.PROFILE_FIELDS) || []).map((f) => f.key));
    for (const f of list) if (f && f.key) taken.add(f.key);
    if (profile && typeof profile === "object") {
      for (const k of Object.keys(profile)) if (/^custom_/.test(k)) taken.add(k);
    }
    const slug = n.replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 48);
    if (!slug) return "";
    let key = "custom_" + slug;
    let i = 2;
    while (taken.has(key)) key = "custom_" + slug + "_" + i++;
    return key;
  }

  function builtInKeyForLabel(label) {
    const cfg = global && global.__OF && global.__OF.config;
    const aliases = (cfg && cfg.LABEL_ALIASES) || {};
    return aliases[norm(label)] || null;
  }

  function entryFor(d, snap, occ, now) {
    const info = keyInfo(d, occ);
    if (!info.key || info.key === "selector:") return null;
    const s = snap || snapshotOf(d);
    if (String(s.value == null ? "" : s.value).trim() === "") return null;
    return {
      key: info.key,
      labelKey: info.labelKey || null,
      label: cleanCustomLabel(d && d.label).slice(0, 120),
      selector: selectorFor(d && d.el),
      kind: (d && d.kind) || "text",
      profileKey: (d && d.profileKey) || null,
      cat: catFor(d),
      customEligible: !!(d && d.customEligible),
      value: String(s.value),
      optionValue: s.optionValue == null ? "" : String(s.optionValue),
      updatedAt: now || Date.now(),
    };
  }

  // ---- storage shape --------------------------------------------------------
  function normalizeStore(raw) {
    if (raw && typeof raw === "object" && raw.hosts && typeof raw.hosts === "object") {
      if (!raw.version) raw.version = VERSION;
      return raw;
    }
    return { version: VERSION, hosts: {} };
  }

  function hostData(store, host) {
    const key = hostKey(host);
    const h = store && store.hosts && store.hosts[key];
    if (h) return h;
    return { host: key, fields: {}, updatedAt: 0 };
  }

  function pruneStore(store) {
    store = normalizeStore(store);
    for (const h of Object.values(store.hosts)) {
      if (!h || typeof h !== "object") continue;
      if (!h.fields || typeof h.fields !== "object") h.fields = {};
      const entries = Object.entries(h.fields);
      if (entries.length > MAX_FIELDS) {
        entries.sort((a, b) => (b[1].updatedAt || 0) - (a[1].updatedAt || 0));
        h.fields = Object.fromEntries(entries.slice(0, MAX_FIELDS));
      }
    }
    const hosts = Object.entries(store.hosts);
    if (hosts.length > MAX_HOSTS) {
      hosts.sort((a, b) => (b[1].updatedAt || 0) - (a[1].updatedAt || 0));
      store.hosts = Object.fromEntries(hosts.slice(0, MAX_HOSTS));
    }
    return store;
  }

  function upsertEntry(store, host, entry) {
    store = normalizeStore(store);
    if (!entry || !entry.key) return store;
    const key = hostKey(host);
    if (!key) return store;
    const h = store.hosts[key] || (store.hosts[key] = { host: key, fields: {}, updatedAt: 0 });
    h.fields[entry.key] = entry;
    h.updatedAt = entry.updatedAt || Date.now();
    return pruneStore(store);
  }

  function forgetHostIn(store, host) {
    store = normalizeStore(store);
    const key = hostKey(host);
    const h = store.hosts[key];
    const n = h && h.fields ? Object.keys(h.fields).length : 0;
    delete store.hosts[key];
    return n;
  }

  function countEntries(store, host) {
    const h = hostData(normalizeStore(store), host);
    return h && h.fields ? Object.keys(h.fields).length : 0;
  }

  function findEntry(data, d, occ) {
    const fields = (data && data.fields) || {};
    const info = keyInfo(d, occ);
    let entry = info.key && fields[info.key] ? fields[info.key] : null;
    if (!entry && info.labelKey) {
      for (const e of Object.values(fields)) {
        if (e && e.labelKey === info.labelKey) {
          entry = e;
          break;
        }
      }
    }
    if (!entry && d && d.el) {
      for (const e of Object.values(fields)) {
        if (!e || !e.selector) continue;
        try {
          if (d.el.matches && d.el.matches(e.selector)) {
            entry = e;
            break;
          }
        } catch {}
      }
    }
    return entry || null;
  }

  // Apply remembered values to blank descriptors. Existing page content is
  // never overwritten; category gating is applied later by the filler.
  function applyEntries(fields, data) {
    const occ = Object.create(null);
    let applied = 0;
    for (const d of fields || []) {
      const l = norm(d && d.label);
      if (l) occ[l] = (occ[l] || 0) + 1;
      const entry = findEntry(data, d, l ? occ[l] : 0);
      if (!entry) continue;
      if (String(entry.value == null ? "" : entry.value).trim() === "") continue;
      if (!isBlank(d) && d.kind !== "checkbox") continue;
      d.memoryValue = String(entry.value);
      d.memoryOptionValue = entry.optionValue == null ? "" : String(entry.optionValue);
      d.memoryKey = entry.key;
      d.memoryLabel = entry.label;
      d.memoryCat = entry.cat || null;
      d.memorySource = "site-memory";
      applied++;
    }
    return applied;
  }

  // ---- corrections -> profile gaps ------------------------------------------
  // Remembering a correction also fills the matching profile field when the
  // profile has no value for it yet (the AI had nothing to fill, the user typed
  // it by hand). Existing profile values are never overwritten, and voluntary
  // self-ID / work-authorization answers stay site-only.
  const NO_PROFILE_WRITE = new Set(["workAuth", "sponsorship", "veteran", "disability", "gender", "ethnicity"]);

  function profileFieldFor(key) {
    const cfg = global && global.__OF && global.__OF.config;
    const list = (cfg && cfg.PROFILE_FIELDS) || [];
    for (const f of list) if (f && f.key === key) return f;
    return null;
  }

  function profileValueFor(key, entry) {
    const v = String(entry && entry.value != null ? entry.value : "").trim();
    if (!v) return "";
    if (key === "birthday") {
      const m = v.match(/^(\d{4})-(\d{2})-(\d{2})$/);
      if (m) return m[2] + "/" + m[3] + "/" + m[1];
    }
    return v;
  }

  // Returns the profile writes implied by these corrections: only blank
  // factual fields, and only when two corrections do not disagree. A field
  // with no schema key can be learned as a custom profile field when the user
  // edited a real candidate fact; consent/account/person-specific controls and
  // EEO/work-authorization answers never become profile fields.
  function planProfileUpdates(profile, items) {
    const p = profile || {};
    const seen = new Map();
    const out = [];
    for (const item of items || []) {
      if (!item) continue;
      let key = item.profileKey || "";
      let f = key ? profileFieldFor(key) : null;
      let custom = false;

      if (f) {
        if (NO_PROFILE_WRITE.has(key)) continue;
        if (f.internal || f.cat === "eeo" || f.cat === "workauth") continue;
      } else if (key && /^custom_/.test(key)) {
        f = customDefFor(p, key) || {
          key,
          label: cleanCustomLabel(item.label) || key,
          cat: "custom",
          type: "text",
          custom: true,
        };
        custom = true;
        if (f.internal || f.cat === "eeo" || f.cat === "workauth") continue;
      } else {
        if (!item.customEligible || item.historyBlocked) continue;
        if (item.manualHint === "person-specific") continue;
        const label = cleanCustomLabel(item.label);
        if (!label || CUSTOM_FIELD_BLOCK.test(label)) continue;
        const builtIn = builtInKeyForLabel(label);
        if (builtIn) {
          key = builtIn;
          f = profileFieldFor(key);
          if (!f || NO_PROFILE_WRITE.has(key) || f.internal || f.cat === "eeo" || f.cat === "workauth") continue;
        } else {
          key = customKeyFor(label, p);
          if (!key) continue;
          f = customDefFor(p, key) || { key, label, cat: "custom", type: "text", custom: true };
          custom = true;
        }
      }

      const current = String(p[key] != null ? p[key] : "").trim();
      if (current) continue; // never overwrite what the user already has
      const value = profileValueFor(key, item);
      if (!value) continue;
      if (seen.has(key)) {
        if (seen.get(key) !== value) seen.set(key, null); // conflicting corrections
        continue;
      }
      seen.set(key, value);
      out.push({
        key,
        label: f.label || key,
        value,
        custom,
        type: f.type || "text",
        cat: f.cat || (custom ? "custom" : null),
      });
    }
    return out.filter((g) => seen.get(g.key) === g.value);
  }

  // ---- browser runtime ------------------------------------------------------
  const state = {
    host: "",
    tracked: new Map(), // element -> { d, key, expected, source }
    timers: new Map(),
    pending: new Map(), // key -> correction
    onCorrection: null,
    listening: false,
  };

  function currentHost() {
    if (state.host) return state.host;
    try {
      return hostKey(global.location && global.location.hostname);
    } catch {
      return "";
    }
  }

  function storageGet() {
    return new Promise((resolve) => {
      try {
        if (typeof chrome === "undefined" || !chrome.storage || !chrome.storage.local) return resolve(null);
        chrome.storage.local.get(STORAGE_KEY, (v) => resolve(v && v[STORAGE_KEY] ? v[STORAGE_KEY] : null));
      } catch {
        resolve(null);
      }
    });
  }

  function storageSet(store) {
    return new Promise((resolve) => {
      try {
        if (typeof chrome === "undefined" || !chrome.storage || !chrome.storage.local) return resolve();
        chrome.storage.local.set({ [STORAGE_KEY]: store }, () => resolve());
      } catch {
        resolve();
      }
    });
  }

  function storageGetProfile() {
    return new Promise((resolve) => {
      try {
        if (typeof chrome === "undefined" || !chrome.storage || !chrome.storage.local) return resolve({});
        chrome.storage.local.get("profile", (v) => resolve((v && v.profile) || {}));
      } catch {
        resolve({});
      }
    });
  }

  function storageSetProfile(profile) {
    return new Promise((resolve) => {
      try {
        if (typeof chrome === "undefined" || !chrome.storage || !chrome.storage.local) return resolve();
        chrome.storage.local.set({ profile }, () => resolve());
      } catch {
        resolve();
      }
    });
  }

  function emit() {
    if (typeof state.onCorrection !== "function") return;
    try {
      state.onCorrection(Array.from(state.pending.values()));
    } catch {}
  }

  function check(d) {
    if (!d) return;
    let rec = null;
    for (const r of state.tracked.values()) {
      if (r.d === d) {
        rec = r;
        break;
      }
    }
    if (!rec) return;
    const cur = snapshotOf(d);
    if (sameSnapshot(cur, rec.expected) || String(cur.value || "").trim() === "") {
      state.pending.delete(rec.key);
      emit();
      return;
    }
    const entry = entryFor(d, cur, rec.occ || 0, Date.now());
    if (!entry) {
      state.pending.delete(rec.key);
      emit();
      return;
    }
    state.pending.set(rec.key, entry);
    emit();
  }

  function onEdit(e) {
    if (!e || !e.isTrusted) return; // ignore programmatic input/change events
    const target = e.target;
    if (!target) return;
    const rec = state.tracked.get(target);
    if (!rec) return;
    const kind = rec.d && rec.d.kind;
    const delay = ["text", "textarea", "email", "tel", "url", "number", "date"].includes(kind) ? 550 : 120;
    const old = state.timers.get(target);
    if (old) clearTimeout(old);
    const t = setTimeout(() => {
      state.timers.delete(target);
      check(rec.d);
    }, delay);
    state.timers.set(target, t);
  }

  function init(opts) {
    opts = opts || {};
    state.host = hostKey(opts.host || (global.location && global.location.hostname));
    state.onCorrection = opts.onCorrection || null;
    if (!state.listening && typeof document !== "undefined" && document.addEventListener) {
      state.listening = true;
      document.addEventListener("input", onEdit, true);
      document.addEventListener("change", onEdit, true);
    }
    return state.host;
  }

  function resetTracking() {
    for (const t of state.timers.values()) clearTimeout(t);
    state.timers.clear();
    state.tracked.clear();
    state.pending.clear();
    emit();
  }

  function trackField(d, source, occ) {
    if (!d || !d.el || d.kind === "file") return;
    const info = keyInfo(d, occ);
    if (!info.key || info.key === "selector:") return;
    const rec = {
      d,
      key: info.key,
      occ: Number(occ) > 0 ? Number(occ) : 0,
      expected: snapshotOf(d),
      source: source || "profile",
    };
    if (d.kind === "radio" && Array.isArray(d.radioOptions)) {
      for (const r of d.radioOptions) if (r && r.el) state.tracked.set(r.el, rec);
    } else {
      state.tracked.set(d.el, rec);
    }
  }

  function trackReport(fields, report) {
    const byIndex = new Map((fields || []).map((f) => [f.index, f]));
    const occ = Object.create(null);
    const occByIndex = new Map();
    for (const f of fields || []) {
      const l = norm(f && f.label);
      if (l) occ[l] = (occ[l] || 0) + 1;
      occByIndex.set(f.index, l ? occ[l] : 0);
    }
    for (const r of report || []) {
      if (!r || r.status === "skipped-category") continue;
      const f = byIndex.get(r.index);
      if (!f) continue;
      // A recognised field with no schema key is a candidate for a learned
      // profile field. It is tracked even while blank, so the user's first
      // hand-typed answer can offer "Remember & add to profile".
      if (!f.profileKey && customEligible(f)) f.customEligible = true;
      // Filled fields become corrections when edited. Fields OpenFill
      // recognised but left blank (a profile value that is missing, e.g. GPA)
      // are tracked too, so a hand-typed answer can be remembered for this site.
      // manualHint fields (headline/bio, references) are site-only values, but
      // they are still recognised controls and can be remembered.
      if (
        r.status !== "filled" &&
        !f.profileKey &&
        f.historyValue == null &&
        !f.historyBlocked &&
        !f.manualHint &&
        !f.customEligible
      ) continue;
      trackField(f, r.status === "filled" ? r.source || "profile" : "manual", occByIndex.get(r.index));
    }
  }

  function dismissPending() {
    for (const item of state.pending.values()) {
      for (const rec of state.tracked.values()) {
        if (rec.key === item.key) rec.expected = snapshotOf(rec.d);
      }
    }
    state.pending.clear();
    emit();
  }

  async function load(host) {
    const store = normalizeStore(await storageGet());
    return hostData(store, host || currentHost());
  }

  async function rememberPending() {
    const items = Array.from(state.pending.values()).filter(
      (x) => x && String(x.value == null ? "" : x.value).trim() !== ""
    );
    if (!items.length) return { saved: 0, profileAdded: [] };
    const host = currentHost();
    if (!host) return { saved: 0, profileAdded: [] };
    const store = normalizeStore(await storageGet());
    for (const item of items) upsertEntry(store, host, item);
    await storageSet(store);

    // Also add missing factual details to the profile, so the same answer is
    // available on other sites and to the Settings assistant.
    let profileAdded = [];
    try {
      const profile = await storageGetProfile();
      profileAdded = planProfileUpdates(profile, items);
      if (profileAdded.length) {
        for (const gap of profileAdded) profile[gap.key] = gap.value;
        const custom = profileAdded.filter((g) => g.custom);
        if (custom.length) {
          if (!Array.isArray(profile.customFields)) profile.customFields = [];
          for (const gap of custom) {
            if (!profile.customFields.some((f) => f && f.key === gap.key)) {
              profile.customFields.push({
                key: gap.key,
                label: gap.label,
                cat: gap.cat || "custom",
                type: gap.type || "text",
              });
            }
          }
        }
        await storageSetProfile(profile);
      }
    } catch {}

    for (const item of items) {
      for (const rec of state.tracked.values()) {
        if (rec.key === item.key) rec.expected = snapshotOf(rec.d);
      }
    }
    state.pending.clear();
    emit();
    return { saved: items.length, profileAdded };
  }

  async function profileGaps(items) {
    return planProfileUpdates(await storageGetProfile(), items);
  }

  async function forgetHost() {
    const host = currentHost();
    if (!host) return 0;
    const store = normalizeStore(await storageGet());
    const n = forgetHostIn(store, host);
    await storageSet(store);
    state.pending.clear();
    emit();
    return n;
  }

  async function count(host) {
    const store = normalizeStore(await storageGet());
    return countEntries(store, host || currentHost());
  }

  const api = {
    STORAGE_KEY,
    VERSION,
    norm,
    hostKey,
    selectorFor,
    keyInfo,
    snapshotOf,
    sameSnapshot,
    isBlank,
    entryFor,
    normalizeStore,
    hostData,
    pruneStore,
    upsertEntry,
    forgetHostIn,
    countEntries,
    findEntry,
    applyEntries,
    planProfileUpdates,
    profileValueFor,
    customEligible,
    customKeyFor,
    cleanCustomLabel,
    profileGaps,
    init,
    resetTracking,
    trackField,
    trackReport,
    dismissPending,
    load,
    rememberPending,
    forgetHost,
    count,
    pending: () => Array.from(state.pending.values()),
  };

  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else {
    const w = global && global.__OF ? global.__OF : (global.__OF = {});
    w.siteMemory = api;
  }
})(typeof self !== "undefined" ? self : globalThis);
