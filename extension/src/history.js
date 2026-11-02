/* OpenFill — structured work/education history helpers (no DOM, no chrome).
 *
 * Shared by the Options page (window.__OF.history) and Node tests. The AI
 * history extractor is allowed to fill only values it can point to in the
 * resume: anything ungrounded is blanked (dates/major/summary) or the whole
 * row is dropped (company/school/degree), so the forms can never gain invented
 * employers, schools or dates.
 */
(function (global) {
  "use strict";

  function normForMatch(s) {
    return String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  }

  function contextFor(text) {
    const norm = normForMatch(text);
    return { norm, compact: norm.replace(/\s+/g, "") };
  }

  function groundedIn(ctx, value) {
    const v = normForMatch(value);
    if (!v) return true;
    if (ctx.norm.includes(v)) return true;
    const compact = v.replace(/\s+/g, "");
    return compact.length >= 3 && ctx.compact.includes(compact);
  }

  function summaryGrounded(ctx, summary) {
    const words = String(summary || "").toLowerCase().match(/[a-z0-9]{4,}/g) || [];
    if (!words.length) return false;
    const hits = words.filter((w) => ctx.norm.includes(w) || ctx.compact.includes(w)).length;
    return hits / words.length >= 0.6;
  }

  function keepGrounded(ctx, value, max) {
    const s = String(value || "").trim().slice(0, max);
    return s && groundedIn(ctx, s) ? s : "";
  }

  function cleanWorkItem(ctx, item) {
    if (!item || typeof item !== "object") return null;
    const company = String(item.company || "").trim().slice(0, 85);
    const title = String(item.title || "").trim().slice(0, 85);
    if (!company && !title) return null;
    if (company && !groundedIn(ctx, company)) return null;
    if (title && !groundedIn(ctx, title)) return null;
    const summary = String(item.summary || "").trim().slice(0, 600);
    return {
      company,
      title,
      start: keepGrounded(ctx, item.start, 24),
      end: keepGrounded(ctx, item.end, 24),
      summary: summary && summaryGrounded(ctx, summary) ? summary : "",
    };
  }

  function cleanEduItem(ctx, item) {
    if (!item || typeof item !== "object") return null;
    const school = String(item.school || "").trim().slice(0, 120);
    const degree = String(item.degree || "").trim().slice(0, 60);
    if (!school && !degree) return null;
    if (school && !groundedIn(ctx, school)) return null;
    if (degree && !groundedIn(ctx, degree)) return null;
    return {
      school,
      degree,
      major: keepGrounded(ctx, item.major, 75),
      startYear: keepGrounded(ctx, item.startYear, 8),
      endYear: keepGrounded(ctx, item.endYear, 8),
      gpa: keepGrounded(ctx, item.gpa, 12),
    };
  }

  function historyKey(kind, r) {
    const parts = kind === "work"
      ? [r.company, r.title, r.start, r.end]
      : [r.degree, r.school, r.endYear];
    return parts.map((v) => String(v || "").toLowerCase().trim()).join("|");
  }

  function historyLooseKey(kind, r) {
    const parts = kind === "work" ? [r.company, r.title] : [r.school, r.degree];
    return parts.map((v) => String(v || "").toLowerCase().trim()).join("|");
  }

  function sanitize(kind, ctx, list, max) {
    const clean = kind === "work" ? cleanWorkItem : cleanEduItem;
    return (Array.isArray(list) ? list : []).slice(0, max).map((x) => clean(ctx, x)).filter(Boolean);
  }

  const api = {
    normForMatch,
    contextFor,
    groundedIn,
    summaryGrounded,
    cleanWorkItem,
    cleanEduItem,
    historyKey,
    historyLooseKey,
    sanitize,
  };

  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else {
    const w = global && global.__OF ? global.__OF : (global.__OF = {});
    w.history = api;
  }
})(typeof self !== "undefined" ? self : globalThis);
