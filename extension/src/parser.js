/* OpenFill — form parser: enumerates visible form controls into descriptors. */
(function () {
  "use strict";
  if (window.__OF && window.__OF.parser) return;
  const u = window.__OF.util;

  const parser = { parseForm };

  const CONTROL = 'input:not([type="hidden"]),textarea,select';
  const SKIP = 'input[type="submit"],input[type="button"],input[type="image"],button';

  // Elements not visible / too weird get skipped but recaptcha/honeypots too.
  function isVisible(el) {
    if (!el.getClientRects().length) return false;
    const st = getComputedStyle(el);
    if (st.visibility === "hidden" || st.opacity === "0") return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  }

  function isRecaptchaish(el) {
    const aria = el.getAttribute("aria-label") || "";
    if (aria && /recaptcha|sign in with|not a robot/i.test(aria)) return true;
    const nameAttr = (el.name || "").toLowerCase();
    if (/g-recaptcha|recaptcha|h_captcha|hcaptcha|captcha|honeypot/.test(nameAttr)) return true;
    return false;
  }

  // --- label discovery ----------------------------------------------------
  function labelFor(el) {
    // 1) <label for>
    if (el.id) {
      const l = document.querySelector(`label[for="${CSS.escape(el.id)}"]`);
      if (l && l.textContent.trim()) return clean(l);
    }
    // 2) wrapping label
    const wrap = el.closest("label");
    if (wrap && wrap.textContent.trim()) return clean(wrap);
    // 3) aria
    const ariaLbl = el.getAttribute("aria-label");
    if (ariaLbl && ariaLbl.trim()) return ariaLbl.trim();
    const ariaBy = el.getAttribute("aria-labelledby");
    if (ariaBy) {
      const parts = ariaBy.split(/\s+/).map((i) => document.getElementById(i)).filter(Boolean);
      const t = parts.map((p) => p.textContent.trim()).join(" ").trim();
      if (t) return t;
    }
    // 4) preceding sibling or ancestor's previous visible text
    const near = nearestText(el);
    if (near) return near;
    // 5) name-ish fallbacks
    const nameAttr = el.getAttribute("name");
    if (nameAttr) return humanize(nameAttr);
    const idAttr = el.getAttribute("id");
    if (idAttr) return humanize(idAttr.split("_").slice(-1)[0] || idAttr);
    return "";
  }

  function clean(labelEl) {
    // strip candidate asterisks/colons
    let t = (labelEl.textContent || "").trim();
    t = t.replace(/\s*\*\s*$/, "").replace(/[:：]\s*$/, "");
    return t.slice(0, 120);
  }

  function humanize(s) {
    return String(s || "")
      .replace(/[\[\]]/g, " ")
      .replace(/^[a-z]+\d{2,4}_/, "")
      .replace(/[_\-a-zA-Z]*?([A-Z][a-z])/g, "$1")
      .replace(/[_-]+/g, " ")
      .trim();
  }

  function nearestText(el) {
    // Checks in order: previous sibling text, ancestor block's first text
    const scope = [
      () => sibText(el),
      () => parentPrevText(el),
    ];
    for (const f of scope) {
      try {
        const t = f();
        if (t) return t;
      } catch {}
    }
    return "";
  }

  function sibText(el) {
    let n = el.previousElementSibling;
    for (let i = 0; n && i < 4; i++, n = n.previousElementSibling) {
      // A sibling form control (or a wrapper around one) is not a label. This
      // matters for paired month/year selects: the year select's previous
      // sibling is the month select, whose text is just its option list.
      if (n.matches && n.matches("input,select,textarea,button")) continue;
      if (n.querySelector && n.querySelector("input,select,textarea,button")) continue;
      const t = (n.textContent || "").trim();
      if (t && !/^(select|choose|month|year|--)/i.test(t)) return t.slice(0, 120);
    }
    return "";
  }

  function parentPrevText(el) {
    let p = el.parentElement;
    for (let d = 0; p && d < 4; d++) {
      const t = sibText(p);
      if (t) return t;
      // check text nodes directly before this parent inside grandparent
      const g = p.parentElement;
      if (g) {
        for (const child of g.childNodes) {
          if (child === p) break;
          if (child.nodeType === 3) {
            const txt = (child.textContent || "").trim();
            if (txt) continue;
          }
        }
      }
      p = p.parentElement;
    }
    return "";
  }

  // --- options ------------------------------------------------------------
  function getOptions(el) {
    if (el.tagName === "SELECT") {
      return Array.from(el.options).map((o) => ({ value: o.value, text: o.textContent.trim() }));
    }
    // react-select style: hidden input + list box options rendered elsewhere
    if (el.getAttribute("role") === "combobox" || /select__input/i.test(el.className || "")) {
      const opts = [];
      const maybe = document.querySelectorAll('[role="option"], .react-select__selected-option, li[id^="react-select"]');
      for (const o of Array.from(maybe).slice(0, 60)) {
        if (o.getAttribute("role") === "option" || /react-select/i.test(o.id || "")) {
          const t = (o.textContent || "").trim();
          if (t) opts.push({ value: null, text: t });
        }
      }
      return opts;
    }
    return [];
  }

  function kindOf(el) {
    const t = (el.type || "").toLowerCase();
    switch (el.tagName) {
      case "SELECT":
        return "select";
      case "TEXTAREA":
        return "textarea";
      case "INPUT":
        if (["email", "tel", "url", "number", "date", "file", "checkbox", "radio"].includes(t)) return t;
        return "text";
      default:
        return null;
    }
  }

  const MONTH_NAMES = /^(january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sep|sept|oct|nov|dec)\.?$/i;

  // Paired date dropdowns (Ashby, Workday, many ATSs) are two bare <select>s:
  // one lists months, the next lists years. Their only visible label is the
  // group heading ("Start Date"). Detect the option shape so the planner can
  // fill the year and month independently instead of treating the month's
  // option text as the year select's label.
  function datePartOf(el) {
    if (el.tagName !== "SELECT" || !el.options) return null;
    const texts = Array.from(el.options)
      .map((o) => (o.textContent || "").trim())
      .filter((t) => t && !/^(select|choose|month|year|--)/i.test(t));
    if (!texts.length) return null;
    const months = texts.filter((t) => MONTH_NAMES.test(t)).length;
    const years = texts.filter((t) => /^(19|20)\d{2}$/.test(t)).length;
    if (texts.length >= 10 && months >= 10) return "month";
    if (texts.length >= 5 && years >= 5) return "year";
    return null;
  }

  function parseForm(root) {
    const scope = root || document;
    const found = scope.querySelectorAll(CONTROL);
    const out = [];
    for (const el of found) {
      const kind = kindOf(el);
      if (!kind) continue;
      if (el.type && ["submit", "button", "image", "reset"].includes(el.type.toLowerCase())) continue;
      if (!isVisible(el)) continue;
      if (isRecaptchaish(el)) continue;
      if (el.disabled || el.readOnly) continue;

      const label = labelFor(el);
      const datePart = datePartOf(el);
      const dateLabel = datePart && label && !new RegExp("\\b" + datePart + "\\b", "i").test(label)
        ? (label + " " + datePart).slice(0, 120)
        : label;
      const d = {
        index: out.length,
        kind,
        el,
        label: dateLabel,
        datePart,
        name: el.getAttribute("name") || "",
        id: el.id || "",
        placeholder: el.getAttribute("placeholder") || "",
        required: !!(el.required || el.getAttribute("aria-required") === "true" || el.closest("form")?.querySelector(`label[for="${el.id}"]`)?.textContent.includes("*")),
        options: getOptions(el),
        frame: window === window.top ? null : window.location.href,
      };
      // radios grouped by name — treat group as one label
      if (kind === "radio") {
        const grp = Array.from(document.querySelectorAll(`input[type="radio"][name="${CSS.escape(d.name)}"]`)).filter(isVisible);
        if (!grp.length || grp[0] !== el) continue; // only first passes beyond here
        d.radioOptions = grp.map((r) => ({
          el: r,
          text: (r.getAttribute("aria-label") || (r.closest("label")?.textContent || r.value) || "").trim() || r.value,
        }));
        if (!d.radioOptions.length) continue;
      }
      out.push(d);
    }
    return out;
  }

  // ---- state helpers ------------------------------------------------------
  const STATE_MAP = {
    "alabama": "AL", "alaska": "AK", "arizona": "AZ", "arkansas": "AR", "california": "CA",
    "colorado": "CO", "connecticut": "CT", "delaware": "DE", "district of columbia": "DC",
    "florida": "FL", "georgia": "GA", "hawaii": "HI", "idaho": "ID", "illinois": "IL",
    "indiana": "IN", "iowa": "IA", "kansas": "KS", "kentucky": "KY", "louisiana": "LA",
    "maine": "ME", "maryland": "MD", "massachusetts": "MA", "michigan": "MI", "minnesota": "MN",
    "mississippi": "MS", "missouri": "MO", "montana": "MT", "nebraska": "NE", "nevada": "NV",
    "new hampshire": "NH", "new jersey": "NJ", "new mexico": "NM", "new york": "NY",
    "north carolina": "NC", "north dakota": "ND", "ohio": "OH", "oklahoma": "OK",
    "oregon": "OR", "pennsylvania": "PA", "rhode island": "RI", "south carolina": "SC",
    "south dakota": "SD", "tennessee": "TN", "texas": "TX", "utah": "UT", "vermont": "VT",
    "virginia": "VA", "washington": "WA", "west virginia": "WV", "wisconsin": "WI", "wyoming": "WY",
  };
  const REVERSE_S = Object.entries(STATE_MAP).reduce((r, [n, a]) => ((r[a.toLowerCase()] = n), r), {});

  function stateFor(value) {
    // accept "New York", "NY" both ways
    const v = u.norm(value);
    if (STATE_MAP[v]) return STATE_MAP[v];
    if (REVERSE_S[v]) return value.toLowerCase() === REVERSE_S[v] ? STATE_MAP[REVERSE_S[v]] : value;
    return value;
  }

  parser.STATE_MAP = STATE_MAP;
  parser.stateFor = stateFor;

  const w = window.__OF || (window.__OF = {});
  w.parser = parser;
})();
