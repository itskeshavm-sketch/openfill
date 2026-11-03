/* OpenFill — fill repeated employer/education blocks from structured history.
 *
 * Real application forms repeat the same labels under "Previous Employer 1/2/3"
 * headings. The normal matcher deliberately fills a repeated profile value only
 * once (so "Company Name" elsewhere cannot receive the current employer), which
 * left those blocks empty. This module walks the page headings, assigns each
 * field to its enclosing section, and gives it a one-off history value. Blank
 * fields are planned; values this module wrote on an earlier Fill pass are
 * refreshed, while anything the user (or the site) put there is preserved.
 */
(function () {
  "use strict";
  if (window.__OF && window.__OF.historyFill) return;
  const u = window.__OF.util;

  const BOUNDARY = "h1,h2,h3,h4,h5,h6,legend,[role=heading]";
  const MONTHS = {
    jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6,
    jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12,
  };
  const MONTH_NAMES = [
    "", "January", "February", "March", "April", "May", "June",
    "July", "August", "September", "October", "November", "December",
  ];

  // Values this planner wrote during an earlier Fill pass on this page. A
  // second pass may refresh them, but a user's edit must never be overwritten.
  // Keyed by element so it survives the fresh field descriptors each scan
  // creates.
  const written = new WeakMap();

  function noteWritten(el, value) {
    if (!el) return;
    written.set(el, String(value == null ? "" : value));
  }

  function isBlank(d) {
    if (!d || !d.el) return true;
    if (d.kind === "select") {
      const o = d.el.options && d.el.options[d.el.selectedIndex];
      if (!o) return true;
      return !String(o.value || "").trim() || /^(select|choose|--)/i.test(String(o.textContent || "").trim());
    }
    return !String(d.el.value == null ? "" : d.el.value).trim();
  }

  function visible(el) {
    if (!el || !el.getClientRects().length) return false;
    return true;
  }

  function textOf(el) {
    return String((el && el.textContent) || "").replace(/\s+/g, " ").trim().slice(0, 120);
  }

  function isCurrentWork(t) {
    return /\bcurrent\s+(?:employer|company|organi[sz]ation|employment|role|position|job)\b/.test(t);
  }

  function workHeading(text) {
    const t = u.norm(text);
    if (isCurrentWork(t)) return { type: "work", current: true, explicit: null };
    let m = t.match(/\b(?:previous|prior|past)\s+(?:employer|company|organi[sz]ation)\s*#?\s*(\d+)?\b/);
    if (m) return { type: "work", current: false, explicit: m[1] ? Number(m[1]) : null };
    m = t.match(/^(?:employer|company|organi[sz]ation)\s*#?\s*(\d+)\b/);
    if (m) return { type: "work", current: false, explicit: m[1] ? Number(m[1]) : null };
    return null;
  }

  function eduHeading(text) {
    const t = u.norm(text);
    let m = t.match(/\b(?:education|academic|qualification)\s*#?\s*(\d+)?\b/);
    if (m) return { type: "edu", explicit: m[1] ? Number(m[1]) : null, rank: null };
    m = t.match(/^(?:school|college|university)\s*#?\s*(\d+)\b/);
    if (m) return { type: "edu", explicit: Number(m[1]), rank: null };
    if (/\bpost[- ]?graduation\b/.test(t)) return { type: "edu", explicit: null, rank: "post" };
    if (/^graduation\b/.test(t)) return { type: "edu", explicit: null, rank: "grad" };
    return null;
  }

  function headingInfo(text) {
    return workHeading(text) || eduHeading(text);
  }

  // All visible block headings in DOM order. Nested nodes with the same text
  // (h3 > b, legend > span) are collapsed to the outermost one.
  function boundaries() {
    const out = [];
    const push = (el) => {
      if (!el || !visible(el)) return;
      const text = textOf(el);
      if (!text) return;
      if (out.some((b) => b.el === el || b.el.contains(el))) return;
      out.push({ el, text, info: headingInfo(text) });
    };
    for (const el of document.querySelectorAll(BOUNDARY)) push(el);
    // Bold pseudo-headings used by some forms, but only employer/education ones.
    for (const el of document.querySelectorAll("strong,b")) {
      const text = textOf(el);
      if (text && headingInfo(text)) push(el);
    }
    out.sort((a, b) => {
      const pos = a.el.compareDocumentPosition(b.el);
      if (pos & Node.DOCUMENT_POSITION_FOLLOWING) return -1;
      if (pos & Node.DOCUMENT_POSITION_PRECEDING) return 1;
      return 0;
    });
    return out;
  }

  function hasCurrentRole(work) {
    if (!work.length) return false;
    return /present|current|now|ongoing|till date|to date/i.test(String(work[0].end || ""));
  }

  function eduRank(degree) {
    const s = u.norm(degree);
    if (/phd|doctor/.test(s)) return 6;
    if (/mba|master|m\.?tech|m\.?s\b|m\.?sc|post graduate|pgdm|pgp/.test(s)) return 5;
    if (/b\.?tech|b\.?e\b|b\.?sc|b\.?com|bachelor|bba|undergraduate/.test(s)) return 4;
    return 0;
  }

  function pickEdu(edu, h) {
    if (!edu.length) return null;
    if (h.explicit) return edu[h.explicit - 1] || null;
    if (h.rank === "post") return edu.find((e) => eduRank(e.degree) >= 5) || null;
    if (h.rank === "grad") return edu.find((e) => eduRank(e.degree) === 4) || null;
    return edu[0];
  }

  // "Feb 2023" → { year, month }; "12/2025" and "2025" also accepted.
  function monthYear(raw) {
    const s = String(raw || "").trim();
    if (!s || /present|current|now|ongoing/i.test(s)) return null;
    let m = s.match(/([A-Za-z]{3,9})\.?\s*(\d{4})/);
    if (m) {
      const mon = MONTHS[m[1].slice(0, 3).toLowerCase()];
      if (mon) return { year: Number(m[2]), month: mon };
    }
    m = s.match(/(\d{1,2})[\/\-](\d{4})/);
    if (m) {
      const mon = Number(m[1]);
      if (mon >= 1 && mon <= 12) return { year: Number(m[2]), month: mon };
    }
    m = s.match(/^(\d{4})$/);
    if (m) return { year: Number(m[1]), month: 1 };
    return null;
  }

  function dateValue(raw, el, datePart) {
    const ym = monthYear(raw);
    if (!ym) return null;
    if (datePart === "year") return String(ym.year);
    if (datePart === "month") return MONTH_NAMES[ym.month] || null;
    const mm = String(ym.month).padStart(2, "0");
    const type = String((el && el.type) || "").toLowerCase();
    if (type === "month") return ym.year + "-" + mm;
    if (type === "date") return ym.year + "-" + mm + "-01";
    return mm + "/" + ym.year;
  }

  function workField(label, d) {
    const l = u.norm(label);
    if (!l) return null;
    if (/\b(list all|all roles|overview|employment history|worked at)\b/.test(l)) return null;
    if (/\b(reason for leaving|ctc|salary|compensation|reporting manager|manager name|employment type|work location|location)\b/.test(l)) return null;
    if (/\b(company|employer|organi[sz]ation)\b/.test(l)) return "company";
    if (/\b(designation|title|position)\b/.test(l)) return "title";
    if (/^(from|start|date of joining|joining date|working here since|since)\b/.test(l)) return "start";
    if (/^(to|end|until|date of leaving|last working|leaving date)\b/.test(l)) return "end";
    if (d.kind === "textarea" && /\b(what did you do|responsibilit|duties|achiev|role description|job description|describe)\b/.test(l)) return "summary";
    return null;
  }

  function workValue(row, field, d) {
    if (!row) return null;
    if (field === "company") return String(row.company || "").trim() || null;
    if (field === "title") return String(row.title || "").trim() || null;
    if (field === "summary") return String(row.summary || "").trim() || null;
    if (field === "start") return dateValue(row.start, d.el, d.datePart);
    if (field === "end") return dateValue(row.end, d.el, d.datePart);
    return null;
  }

  function eduField(label, d) {
    const l = u.norm(label);
    if (!l) return null;
    if (/\b(school|college|university|institution)\b/.test(l)) return "school";
    if (/\b(degree|qualification|education level)\b/.test(l)) return "degree";
    if (/\b(major|field of study|discipline|speciali[sz]ation|stream)\b/.test(l)) return "major";
    if (/\b(gpa|cgpa|grade|percentage|score)\b/.test(l)) return "gpa";
    if (/\b(start date|start)\b.*\byear\b/.test(l)) return "startYear";
    if (/\b(end date|end|graduation)\b.*\byear\b/.test(l)) return "endYear";
    if (/\b(graduation year|passing year|end year|year of passing|to)\b/.test(l)) return "endYear";
    if (/\b(start year|from|year of admission|joining year)\b/.test(l)) return "startYear";
    return null;
  }

  function eduValue(row, field, d) {
    if (!row) return null;
    if (field === "degree") return String(row.degree || "").trim() || null;
    if (field === "school" || field === "major" || field === "gpa") return String(row[field] || "").trim() || null;
    if (field === "startYear" || field === "endYear") {
      if (d.datePart === "month") return null;
      const v = String(row[field] || "").trim();
      if (!v) return null;
      return d.el.type === "number" ? Number(v) : v;
    }
    return null;
  }

  function plan(fields, profile) {
    const work = (Array.isArray(profile && profile.workHistory) ? profile.workHistory : [])
      .filter((r) => r && (r.company || r.title));
    const edu = (Array.isArray(profile && profile.educationHistory) ? profile.educationHistory : [])
      .filter((r) => r && (r.school || r.degree));
    if (!work.length && !edu.length) return 0;

    const heads = boundaries();
    if (!heads.length) return 0;
    const hasCurrent = hasCurrentRole(work) || heads.some((h) => h.info && h.info.type === "work" && h.info.current);
    const offset = hasCurrent ? 1 : 0;
    let seq = offset;
    let hi = -1;
    let planned = 0;

    for (const f of fields) {
      while (hi + 1 < heads.length && (heads[hi + 1].el.compareDocumentPosition(f.el) & Node.DOCUMENT_POSITION_FOLLOWING)) hi++;
      if (hi < 0) continue;
      const h = heads[hi];
      if (!h.info) continue;

      const field = h.info.type === "work" ? workField(f.label, f) : eduField(f.label, f);
      if (!field) {
        // A bare "Location" inside a repeated employer block is that job's
        // work location, not the candidate's current city. The generic matcher
        // maps exact "Location" to city for standalone fields; keep it manual
        // here so we never invent an employer location.
        if (h.info.type === "work" && f.profileKey === "city" && /\blocation\b/.test(u.norm(f.label))) {
          f.historyBlocked = true;
          f.historyReason = "history-location";
        }
        continue;
      }

      if (!isBlank(f)) {
        // Refresh a value this planner wrote earlier (the profile may have
        // changed since), but preserve a hand-edited or site-provided value.
        // Marking it blocked also stops the generic matcher from replacing it
        // with a flat profile value such as the current employer.
        const last = written.get(f.el);
        if (last == null || String(last) !== String(f.el.value)) {
          f.historyBlocked = true;
          f.historyReason = "history-edited";
          continue;
        }
      }

      if (h.info.type === "work") {
        let idx;
        if (h.info.current) idx = 0;
        else if (h.info.explicit) {
          idx = offset + h.info.explicit - 1;
          seq = Math.max(seq, idx + 1);
        } else {
          idx = seq++;
        }
        const row = work[idx];
        if (!row) {
          // A numbered block with no matching history row must stay empty —
          // never fall back to the generic profile aliases ("Company Name" →
          // current employer, "School / University" → highest degree).
          f.historyBlocked = true;
          continue;
        }
        const value = workValue(row, field, f);
        if (!value) {
          // The row exists but does not state this detail (e.g. GPA for an
          // older degree). Leave it blank rather than borrowing another row's
          // flat profile value.
          f.historyBlocked = true;
          continue;
        }
        f.historyValue = value;
        f.historyCat = "experience";
        f.historySource = idx === 0 ? "current-role-history" : "work-history";
        planned++;
      } else if (h.info.type === "edu") {
        const row = pickEdu(edu, h.info);
        if (!row) {
          f.historyBlocked = true;
          continue;
        }
        const value = eduValue(row, field, f);
        if (!value) {
          f.historyBlocked = true;
          continue;
        }
        f.historyValue = value;
        f.historyCat = "education";
        f.historySource = "education-history";
        planned++;
      }
    }
    return planned;
  }

  const api = { plan, monthYear, dateValue, workField, eduField, headingInfo, noteWritten };
  const w = window.__OF || (window.__OF = {});
  w.historyFill = api;
})();
