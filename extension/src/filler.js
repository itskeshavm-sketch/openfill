/* OpenFill — fills DOM controls (React/Vue/Angular-aware), reports per-field status. */
(function () {
  "use strict";
  if (window.__OF && window.__OF.filler) return;
  const u = window.__OF.util;
  const P = () => window.__OF.parser;

  const filler = { fillFields, fillField };

  // Native setter trick — makes Vue/Angular-classified forms register the change;
  // React 15-19 all respond to input+change events with composition-safe bubbling.
  const nativeInput = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value");
  const nativeArea = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value");

  function setValue(el, value) {
    const desc = el instanceof HTMLTextAreaElement ? nativeArea : nativeInput;
    const setter = desc && desc.set;
    if (setter) setter.call(el, value);
    else el.value = value;
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
  }

  function humanType(el, value) {
    // quick-per-character typing for at most ~40 chars; long answers jump
    const chunks = value.length > 40 ? [value] : value.match(/[\s\S]{1,4}/g) || [];
    return new Promise((res) => {
      let acc = "";
      let i = 0;
      const step = () => {
        if (i >= chunks.length) {
          setValue(el, value);
          return res();
        }
        acc += chunks[i];
        i++;
        const desc = el instanceof HTMLTextAreaElement ? nativeArea : nativeInput;
        const setter = desc && desc.set;
        if (setter) setter.call(el, acc);
        else el.value = acc;
        el.dispatchEvent(new InputEvent("input", { bubbles: true, data: chunks[i - 1] }));
        setTimeout(step, 8 + Math.floor(Math.random() * 22));
      };
      step();
    });
  }

  function clickTrue(el) {
    el.checked = true;
    el.click();
    el.dispatchEvent(new Event("change", { bubbles: true }));
  }

  // Degree equivalence classes — "B.Tech", "Bachelor of Commerce", "B.Sc"
  // and "Bachelor's Degree" are all the same slot on an ATS dropdown.
  function degreeClass(text) {
    const s = u.norm(text);
    if (!s) return null;
    if (/phd|doctor/.test(s)) return "phd";
    if (/m\.?tech|m\.?e\b|master|ms\b|msc|mba|post graduate|postgraduate/.test(s)) return "master";
    if (/b\.?tech|b\.?e\b|b\.?sc|b\.?com|bachelor|bs\b|ba\b|under graduate|undergraduate/.test(s)) return "bachelor";
    if (/high school|ged|secondary|12th|10th/.test(s)) return "hs";
    if (/diploma/.test(s)) return "diploma";
    if (/associate/.test(s)) return "associate";
    return null;
  }

  function selectBest(optionEls, targetText) {
    const t = u.norm(targetText);
    if (!t) return null;
    // 1: exact
    for (const o of optionEls) if (u.norm(o.text) === t || u.norm(o.value) === t) return o;
    // 2: startsWith
    for (const o of optionEls) if (u.norm(o.text).startsWith(t) || t.startsWith(u.norm(o.text))) return o;
    // 3: contains
    for (const o of optionEls) if (u.norm(o.text).includes(t) || t.includes(u.norm(o.text))) return o;
    // 4: equivalence class (degrees) — value phrasing differs per site
    const tc = degreeClass(targetText);
    if (tc) for (const o of optionEls) if (degreeClass(o.text) === tc || degreeClass(o.value) === tc) return o;
    return null;
  }

  function stateValue(d, v) {
    if (/state/i.test(d.label) || d.profileKey === "state") return P().stateFor(v);
    return v;
  }

  function birthdayFor(key) {
    // Common US ordering; date inputs handled separately
    const year = 1995, month = 6, day = 15; // safe placeholder — real values from profile storage
    return { year, month, day };
  }

  // ---- phone variants ---------------------------------------------------------
  // profile.phone = national number as typed (e.g. "5550101234");
  // profile.phoneCode = optional dial code (e.g. "+91").
  // Per field: include the code when the form signals it needs it
  // (placeholder starting with "+", "country code" in the label, …).
  // Fields with a separate country-code dropdown get the plain number here and
  // have the dropdown filled from the phoneCode profile field.
  function phoneVariant(d, profile) {
    const national = String((profile && profile.phone) || "").trim();
    if (!national) return null;
    let code = String((profile && profile.phoneCode) || "").trim();
    if (code && !code.startsWith("+")) code = "+" + code.replace(/[^0-9]/g, "");
    if (!code) return national;

    if (national.startsWith(code)) return national; // user typed code themselves
    const hay = u.norm([d.label, d.placeholder, d.name, d.id].join(" "));
    const wantsCode =
      hay.includes("country code") ||
      (d.placeholder || "").trim().startsWith("+");
    return wantsCode ? code + " " + national : national;
  }

  // Veteran/disability "No" default: pick the option actually phrased as a
  // negative ("I am not a protected veteran", "No, I do not have a disability")
  // — and never "Prefer not to say", which is not a "No".
  function negOptionFor(d, optionEls) {
    if (!optionEls || !optionEls.length) return null;
    if (d.profileKey !== "veteran" && d.profileKey !== "disability") return null;
    const candidates = Array.prototype.slice.call(optionEls);
    const isNeg = (s) => /(^|\b)(i am not|not a protected|do not|don't|dont|no[,.;:!]|^no$)/i.test(u.norm(s));
    for (const o of candidates) { const t = u.norm((o && (o.text || o.label)) || ""); if (t && isNeg(t) && !/prefer/.test(t)) return o; }
    for (const o of candidates) { const t = u.norm((o && o.value) || ""); if (t && isNeg(t) && !/prefer/.test(t)) return o; }
    return null;
  }

  async function fillField(d, value, opts = {}) {
    try {
      d.el.scrollIntoView({ block: "center", behavior: "instant" });
    } catch {}
    try {
      d.el.focus({ preventScroll: true });
    } catch {}

    switch (d.kind) {
      case "select": {
        // A remembered correction stores the exact option value; prefer it so
        // an option whose wording changed slightly still resolves.
        let opt = null;
        if (d.memoryOptionValue != null && d.memoryOptionValue !== "") {
          opt = Array.prototype.find.call(
            d.el.options,
            (o) => String(o.value) === String(d.memoryOptionValue)
          ) || null;
        }
        if (!opt) opt = /^(no|false|0)/i.test(String(value)) ? negOptionFor(d, d.el.options) : null;
        if (!opt) opt = selectBest(d.el.options, stateValue(d, value));
        if (!opt) return { status: "manual", reason: "option-not-found" };
        d.el.selectedIndex = opt.index;
        d.el.dispatchEvent(new Event("change", { bubbles: true }));
        return { status: "filled" };
      }
      case "checkbox": {
        const want = /^(true|yes|y|1)/i.test(String(value));
        if (want && !d.el.checked) clickTrue(d.el);
        else if (!want && d.el.checked) {
          d.el.checked = false;
          d.el.dispatchEvent(new Event("change", { bubbles: true }));
        }
        return { status: "filled" };
      }
      case "radio": {
        let o = null;
        if (d.memoryOptionValue != null && d.memoryOptionValue !== "") {
          o = (d.radioOptions || []).find((r) => String(r.el.value) === String(d.memoryOptionValue)) || null;
        }
        if (!o) o = negOptionFor(d, d.radioOptions || []) || selectBest(d.radioOptions || [], String(value));
        if (!o) return { status: "manual", reason: "option-not-found" };
        clickTrue(o.el);
        return { status: "filled" };
      }
      case "date": {
        const v = value;
        d.el.value = v; // native date inputs take yyyy-mm-dd
        d.el.dispatchEvent(new Event("input", { bubbles: true }));
        d.el.dispatchEvent(new Event("change", { bubbles: true }));
        return { status: "filled" };
      }
      case "file": {
        return { status: "manual", reason: "file-input-signin-protected" };
      }
      default: {
        const typed = opts.humanType !== false;
        if (typed) await humanType(d.el, value);
        else setValue(d.el, value);
        return { status: "filled" };
      }
    }
  }

  function savedAnswerFor(d, answers) {
    const label = u.norm(d.label);
    if (!label || !answers) return null;
    const exact = answers[label];
    if (exact != null && String(exact).trim() !== "") return exact;
    // The Options UI calls these "match text", so a key may be a phrase from
    // the question rather than the whole label ("over the age of 18" should
    // match "Are you over the age of 18?"). Pick the longest matching key so
    // a specific answer beats a generic one.
    let best = "";
    for (const k of Object.keys(answers)) {
      if (!k || k.length < 4) continue;
      const v = answers[k];
      if (v == null || String(v).trim() === "") continue;
      if (label.includes(k) || k.includes(label)) {
        if (k.length > best.length) best = k;
      }
    }
    return best ? answers[best] : null;
  }

  // values: { profileKey: value }
  async function fillFields(fields, values, { humanType = true, categories = null, answers = null, profile = {} } = {}) {
    const report = [];
    // One profile value may fill only ONE field per page — real forms repeat
    // labels ("Company Name" × prev-employer blocks, "Phone", "Reference
    // Phone"). First field in DOM order wins; later duplicates stay manual.
    // Derived per-question values (work-auth, sponsorship, phone code) are
    // allowed on multiple fields by design.
    const MANY_ALLOWED = new Set(["workAuth", "sponsorship", "phoneCode"]);
    const usedKeys = new Set();
    for (const d of fields) {
      if (d.historyBlocked && !d.historyValue && d.memoryValue == null) {
        report.push({ index: d.index, label: d.label, profileKey: d.profileKey, status: "manual", reason: d.historyReason || "history-blank" });
        continue;
      }
      if (d.manualHint && !d.historyValue && d.memoryValue == null) {
        report.push({ index: d.index, label: d.label, profileKey: d.profileKey, status: "manual", reason: d.manualHint });
        continue;
      }
      let value = undefined;
      let source = "profile";
      if (d.memoryValue != null) {
        // A correction the user explicitly saved for this site wins over the
        // profile, history blocks and AI mappings.
        value = d.memoryValue;
        source = "site-memory";
      } else if (d.historyValue != null && String(d.historyValue).trim()) {
        // One-off value for this repeated block (Previous Employer 2, Education
        // 2, …). Always wins over the profile key the generic matcher guessed.
        value = String(d.historyValue);
        source = d.historySource || "history";
      } else if (d.profileKey === "phone") {
        value = phoneVariant(d, profile);
        source = value && value.indexOf("+") === 0 ? "phone-with-code" : "profile";
      } else if (d.profileKey === "workAuth") {
        value = deriveWorkAuthValue(d, profile);
        source = "work-countries";
      } else if (d.profileKey === "sponsorship") {
        value = deriveSponsorshipValue(d, profile);
        source = "sponsorship";
      } else if (d.profileKey && values[d.profileKey] != null) {
        if (usedKeys.has(d.profileKey) && !MANY_ALLOWED.has(d.profileKey) && (d.confidence || 0) < 0.99) {
          // Ambiguous/substring/AI mapping: a later duplicate stays manual.
          // EXACT matches may legitimately re-use the value (separate "City"
          // in the address block + "Current City" in personal info, etc.).
          report.push({ index: d.index, label: d.label, profileKey: d.profileKey, status: "manual", reason: "duplicate-mapping" });
          continue;
        }
        value = normalizeValue(d, values[d.profileKey]);
      } else if ((d.profileKey === "veteran" || d.profileKey === "disability") && (d.kind === "select" || d.kind === "radio")) {
        // Voluntary self-ID defaults: resumes and cover letters virtually never
        // state these, and the profile leaves them blank — so answer the plain
        // "No" variant instead of leaving the section empty (user instruction).
        // A real profile value ("yes") still wins because the branch above
        // matched first. negOptionFor() picks the option phrased as a negative,
        // never "prefer not to say".
        value = "no";
        source = "default-no";
      } else if (answers) {
        // ratelimit AI answers: only filled when panel marks them
        const al = savedAnswerFor(d, answers);
        if (al != null) {
          value = al;
          source = "saved-answer";
        }
      }
      const cat = d.memoryValue != null
        ? (d.memoryCat || null)
        : d.historyValue != null
          ? (d.historyCat || "experience")
          : (d.profileKey ? (CFG_FIELD_CAT(profile)[d.profileKey] || "personal") : null);
      const allowed = source === "saved-answer"
        ? true
        : d.memoryValue != null
          ? (!categories || !cat || categories[cat] !== false)
          : (d.historyValue != null ? (!categories || categories[cat] !== false) : (d.profileKey ? (!categories || categories[cat] !== false) : false));
      if (!value || !allowed) {
        if (d.kind === "file" && values.__resume) {
          // attach resume when allowed
          const r = await attachResume(d.el, values.__resume);
          report.push({ index: d.index, label: d.label, profileKey: "resume", status: r });
          continue;
        }
        report.push({
          index: d.index,
          label: d.label,
          profileKey: d.profileKey,
          status: value ? "skipped-category" : "manual",
        });
        continue;
      }
      const res = await fillField(d, value, { humanType });
      if (res.status === "filled" && d.historyValue != null && source !== "site-memory") {
        // Record what this element now holds so a later Fill pass can refresh
        // history values without touching anything the user edited.
        try { window.__OF.historyFill.noteWritten(d.el, d.el.value); } catch {}
      }
      if (d.profileKey) usedKeys.add(d.profileKey);
      report.push({ index: d.index, label: d.label, profileKey: d.profileKey, value: String(value).slice(0, 60), status: res.status, reason: res.reason, source });
    }
    return report;
  }

  function CFG_FIELD_CAT(profile) {
    const cfg = window.__OF.config;
    const m = {};
    for (const f of cfg.PROFILE_FIELDS) m[f.key] = f.cat;
    const learned = cfg.customFieldsFor ? cfg.customFieldsFor(profile) : [];
    for (const f of learned) m[f.key] = f.cat || "custom";
    return m;
  }

  function normalizeValue(d, v) {
    if (d.kind === "checkbox") return String(v);
    if (d.kind === "date" && !/^\d{4}-\d{2}-\d{2}$/.test(String(v))) {
      // convert "06/15/1995" or "June 15 1995"
      const m = String(v).match(/(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{4})/);
      if (m) return `${m[3]}-${m[1].padStart(2, "0")}-${m[2].padStart(2, "0")}`;
      const ym = String(v).match(/(\d{4})-(\d{2})/);
      if (ym) return ym[0] + "-01";
    }
    return String(v);
  }

  // Attach a stored resume to a file input
  async function attachResume(fileInput, resumeMeta) {
    try {
      const resp = await new Promise((res) => chrome.runtime.sendMessage({ type: "getResumeFile", id: resumeMeta.id }, (r) => res(r)));
      if (!resp || !resp.data) return "manual";
      const bin = atob(resp.data);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      const f = new File([bytes], resp.name || "resume.pdf", { type: resp.type || "application/pdf" });
      const dt = new DataTransfer();
      dt.items.add(f);
      fileInput.files = dt.files;
      fileInput.dispatchEvent(new Event("change", { bubbles: true }));
      return "filled";
    } catch {
      return "manual";
    }
  }

  const w = window.__OF || (window.__OF = {});
  w.filler = filler;

  // ---- derived work-authorization values ------------------------------------
  // s "countries I'm allowed to work in" list (e.g. "United States, India").
  // When a form question names a country, Yes/No is derived per-country.
  const COUNTRY_HINTS = {
    "united states": ["united states", "usa", "u s", "america"],
    "india": ["india"],
    "united kingdom": ["united kingdom", "uk", "britain"],
    "canada": ["canada"],
    "germany": ["germany"],
    "france": ["france"],
    "australia": ["australia"],
    "netherlands": ["netherlands"],
    "ireland": ["ireland"],
    "japan": ["japan"],
    "singapore": ["singapore"],
    "european union": ["european union", "eu", "europe"],
  };

  function mentionedCountry(qText) {
    if (!qText) return null;
    const s = u.norm(qText);
    for (const [country, aliases] of Object.entries(COUNTRY_HINTS)) {
      for (const a of aliases) if (s.includes(a)) return country;
    }
    return null;
  }

  function countriesInProfile(profile) {
    return String((profile && profile.workCountries) || "")
      .split(",")
      .map((c) => u.norm(c))
      .filter(Boolean);
  }

  function matchesCountry(listEntry, country) {
    return listEntry === country || listEntry.includes(country) || country.includes(listEntry);
  }

  function deriveWorkAuthValue(d, profile) {
    const mc = mentionedCountry(d.label) || mentionedCountry(d.placeholder);
    const list = countriesInProfile(profile);
    if (mc) {
      return list.some((c) => matchesCountry(c, mc)) ? "Yes" : "No";
    }
    // No country named in the question — fall back to an explicit legacy value
    const legacy = u.norm((profile && profile.workAuth) || "");
    if (legacy === "yes" || legacy === "y") return "Yes";
    if (legacy === "no" || legacy === "n") return "No";
    return null; // genuinely ambiguous → stay blank (never invent)
  }

  function deriveSponsorshipValue(d, profile) {
    const explicit = u.norm((profile && profile.sponsorship) || "");
    if (explicit === "yes" || explicit === "y" || explicit === "true") return "Yes";
    if (explicit === "no" || explicit === "n" || explicit === "false") return "No";
    const mc = mentionedCountry(d.label) || mentionedCountry(d.placeholder);
    if (mc) {
      const list = countriesInProfile(profile);
      return list.some((c) => matchesCountry(c, mc)) ? "No" : "Yes";
    }
    return null;
  }

  const w2 = window.__OF || (window.__OF = {});
  w2.filler.deriveWorkAuth = deriveWorkAuthValue;
  w2.filler.deriveSponsorship = deriveSponsorshipValue;
})();
