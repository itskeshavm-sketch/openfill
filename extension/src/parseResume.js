/* parseResume — deterministic, dependency-free resume text → profile fields.
 *
 * Why this exists: the free Cline gateway is frequently down (HTTP 500
 * "empty response content" on 3 of 4 models). AI mapping is great when it
 * answers, but the import must still work when every model is unreachable.
 * This parser ONLY writes facts literally present in the merged text — no
 * guessing, no invented dates/employers. It fills gaps; the AI can refine
 * afterwards.
 *
 * Shared by the options page (window.__OF.parseResume) and Node tests.
 */
(function (global) {
  "use strict";

  const ROLE_WORDS = /\b(engineer|manager|developer|lead|architect|analyst|scientist|consultant|director|intern|designer|administrator|specialist|officer|president|recruiter|programmer)\b/i;
  const HEADING_WORDS = /^(resume|curriculum vitae|summary|profile|experience|work experience|professional experience|education|skills|projects|certifications|awards|languages|additional|contact|references|cover letter)$/i;

  const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
  const MONTH_RE = /\b(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\b/i;
  const MONTH_CANON = {};
  for (const m of MONTHS) MONTH_CANON[m.slice(0, 3).toLowerCase()] = m;

  const COUNTRIES = {
    india: "India",
    "united states": "United States", "united states of america": "United States", usa: "United States", us: "United States",
    "united kingdom": "United Kingdom", uk: "United Kingdom", canada: "Canada", australia: "Australia",
    germany: "Germany", singapore: "Singapore", netherlands: "Netherlands", ireland: "Ireland",
    "new zealand": "New Zealand", "united arab emirates": "United Arab Emirates", uae: "United Arab Emirates",
  };
  const COUNTRY_RE = /\b(India|United States(?: of America)?|USA|U\.S\.A\.?|United Kingdom|UK|Canada|Australia|Germany|Singapore|Netherlands|Ireland|New Zealand|United Arab Emirates|UAE)\b/i;
  const NOT_A_CITY = /^(contact|email|e-mail|phone|mobile|address|resume|curriculum vitae|linkedin|github|website|portfolio)$/i;

  const MAJOR_RE = /\b(Computer Science(?: and Engineering)?|Information Technology|Electrical Engineering|Electronics(?: and Communication)? Engineering|Mechanical Engineering|Civil Engineering|Chemical Engineering|Computer Engineering|Data Science|Mathematics|Physics|Economics|Business Administration|Finance|Accounting)\b/i;

  function cleanLine(s) {
    return String(s || "").replace(/\s+/g, " ").trim();
  }

  function titleCase(s) {
    if (s !== s.toUpperCase()) return s; // keep author's mixed-case spelling
    return s.toLowerCase().replace(/\b[a-z]/g, (c) => c.toUpperCase());
  }

  function pickName(lines) {
    for (const raw of lines.slice(0, 30)) {
      let line = cleanLine(raw);
      if (!line || line.length > 70) continue;
      // Drop a trailing headline/contact block: "NAME — Role", "NAME | phone"
      line = line.split(/\s+[—–|]\s+/)[0].trim();
      if (!line || line.length < 3 || line.length > 55) continue;
      if (HEADING_WORDS.test(line)) continue;
      if (/[@\d]|https?:|linkedin|github|\.com|,|\(|\)/.test(line)) continue;
      if (ROLE_WORDS.test(line)) continue;
      const words = line.split(/\s+/);
      if (words.length < 2 || words.length > 4) continue;
      if (!words.every((w) => /^[A-Z][A-Za-z'’.-]*$/.test(w))) continue;
      return titleCase(line);
    }
    return "";
  }

  function pickPhone(master) {
    const re = /\+?\d[\d\s().-]{8,}\d/g;
    let m;
    while ((m = re.exec(master))) {
      const raw = m[0].trim();
      let digits = raw.replace(/\D/g, "");
      if (digits.length < 10 || digits.length > 13) continue;
      // avoid a stray year range / long numeric id
      if (/^(?:19|20)\d{2}(?:19|20)?\d{2}$/.test(digits)) continue;
      let code = "";
      if (raw.indexOf("+") === 0 && digits.length > 10) {
        code = "+" + digits.slice(0, digits.length - 10);
        digits = digits.slice(-10);
      } else if (digits.length === 11 && digits[0] === "1") {
        code = "+1";
        digits = digits.slice(-10);
      } else if (digits.length === 11 && digits[0] === "0") {
        digits = digits.slice(-10);
      } else if (digits.length !== 10) {
        continue;
      }
      return { phone: digits, phoneCode: code };
    }
    return {};
  }

  function pickLocation(lines) {
    for (const raw of lines.slice(0, 35)) {
      const line = cleanLine(raw);
      const m = COUNTRY_RE.exec(line);
      if (!m) continue;
      let before = line.slice(0, m.index);
      const paren = before.lastIndexOf("(");
      if (paren >= 0) before = before.slice(paren + 1);
      before = before.replace(/[—–|\-:]+$/, "").trim();
      const parts = before.split(",").map((s) => s.trim()).filter(Boolean);
      if (!parts.length) continue;
      let city = parts[parts.length - 1] || parts[0];
      // "Senior Engineer — Sample Town" → take the bit after the dash
      const dash = city.split(/\s+[—–]\s+/);
      if (dash.length > 1) city = dash[dash.length - 1].trim();
      if (!/^[A-Za-z][A-Za-z .'-]{1,40}$/.test(city)) continue;
      if (ROLE_WORDS.test(city) || NOT_A_CITY.test(city)) continue;
      const key = m[1].toLowerCase().replace(/\./g, "");
      const country = COUNTRIES[key] || COUNTRIES[m[1].toLowerCase()] || "";
      if (!country) continue;
      return { city, country };
    }
    return {};
  }

  function pickDegree(lines) {
    const checks = [
      [/\bPh\.?\s?D\b|\bDoctorate\b/i, "PhD"],
      [/\bM\.?\s?Tech\b|\bMaster of Technology\b/i, "M.Tech"],
      [/\bB\.?\s?Tech\b|\bBachelor of Technology\b/i, "B.Tech"],
      [/\bM\.?\s?S\.?\b|\bMaster of Science\b/i, "M.S."],
      [/\bB\.?\s?S\.?\b|\bBachelor of Science\b/i, "B.S."],
      [/\bM\.?\s?E\.?\b|\bMaster of Engineering\b/i, "M.E."],
      [/\bB\.?\s?E\.?\b|\bBachelor of Engineering\b/i, "B.E."],
      [/\bMBA\b|\bMaster of Business Administration\b/i, "MBA"],
      [/\bM\.?\s?A\.?\b|\bMaster of Arts\b/i, "M.A."],
      [/\bB\.?\s?A\.?\b|\bBachelor of Arts\b/i, "B.A."],
      [/\bBachelor\b/i, "Bachelor's"],
      [/\bMaster\b/i, "Master's"],
    ];
    for (const raw of lines) {
      const line = cleanLine(raw);
      for (const [re, label] of checks) if (re.test(line)) return { line, degree: label };
    }
    return {};
  }

  function pickSchool(lines) {
    const re = /((?:[A-Z][A-Za-z&.'’-]*\s+){0,5}(?:University|Institute(?:\s+of\s+Technology)?|College|School(?:\s+of\s+[A-Z][A-Za-z&.'’-]*)?))(?:,\s*([A-Z][A-Za-z .'-]{1,40}))?/;
    for (const raw of lines) {
      const line = cleanLine(raw);
      if (!/\b(University|Institute|College|School)\b/.test(line)) continue;
      const m = re.exec(line);
      if (!m) continue;
      let school = m[1].trim();
      if (m[2]) school += ", " + m[2].trim();
      if (school.length >= 5 && /[A-Za-z]/.test(school)) return { line, school };
    }
    return {};
  }

  function pickCurrentRole(lines) {
    const headIdx = lines.findIndex((l) => /^(?:work\s+|professional\s+)?experience\b/i.test(cleanLine(l)));
    const start = headIdx >= 0 ? headIdx + 1 : 0;
    const range = lines.slice(start, start + 45);
    const entries = [];
    for (const raw of range) {
      const line = cleanLine(raw);
      if (!line) continue;
      if (headIdx >= 0 && /^[A-Z][A-Z\s&/]{2,}$/.test(line)) break; // next section heading
      if (!/[—–|]/.test(line)) continue;
      const parts = line.replace(/^[-•*]\s*/, "").split(/\s+[—–|]\s+/).map((s) => s.trim()).filter(Boolean);
      if (parts.length < 2) continue;
      const titlePart = parts.find((p) => ROLE_WORDS.test(p));
      if (!titlePart) continue;
      const companyPart = parts.find((p) => p !== titlePart && !ROLE_WORDS.test(p) && !/@|https?:|linkedin|github/i.test(p) && !/^(?:19|20)\d{2}$/.test(p));
      if (!companyPart || /\b(?:19|20)\d{2}\b/.test(companyPart)) continue;
      if (!/[A-Za-z]/.test(companyPart) || companyPart.length > 65) continue;
      let company = companyPart.split(",")[0].trim();
      if (!company || ROLE_WORDS.test(company)) continue;
      let title = titlePart.split(",")[0].trim();
      if (!title || title.length > 70) continue;
      entries.push({ company, title, current: /present|current|now\b/i.test(line) });
    }
    if (!entries.length) return {};
    const cur = entries.find((e) => e.current) || entries[0];
    return { currentCompany: cur.company, currentTitle: cur.title };
  }

  function pickYears(master) {
    const m = /\b(\d{1,2})\+?\s*(?:years?|yrs?)\s+(?:of\s+|in\s+|working\s+|building\s+|across\s+)?(?:[a-z][a-z ,/&-]{0,40}?\s+)?experience\b/i.exec(master) ||
      /\b(\d{1,2})\+?\s*(?:years?|yrs?)\s+(?:in|of|working|building|across)\b/i.exec(master);
    if (!m) return "";
    const n = +m[1];
    return n > 0 && n < 60 ? String(n) : "";
  }

  function pickSkills(lines) {
    for (let i = 0; i < lines.length; i++) {
      const line = cleanLine(lines[i]);
      const inline = /^(?:technical\s+)?skills?\s*[:\-]\s*(.+)$/i.exec(line);
      if (inline) return inline[1].replace(/^[-•*]\s*/, "").slice(0, 400).trim();
      if (!/^(?:technical\s+)?skills?\b/i.test(line)) continue;
      const out = [];
      for (let j = i + 1; j < Math.min(lines.length, i + 8); j++) {
        const l = cleanLine(lines[j]);
        if (!l) continue;
        if (/^[A-Z][A-Z\s&/]{2,}$/.test(l)) break; // next heading
        if (HEADING_WORDS.test(l)) break;
        out.push(l.replace(/^[-•*]\s*/, ""));
      }
      if (out.length) return out.join(", ").replace(/,\s*,/g, ",").slice(0, 400).trim();
    }
    return "";
  }

  function parseResume(master) {
    const text = String(master || "").replace(/\r/g, "");
    const lines = text.split("\n");
    const out = {};

    const name = pickName(lines);
    if (name) {
      out.fullName = name;
      const parts = name.split(/\s+/);
      out.firstName = parts[0];
      out.lastName = parts[parts.length - 1];
    }

    const email = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/.exec(text);
    if (email) out.email = email[0];

    const phone = pickPhone(text);
    if (phone.phone) { out.phone = phone.phone; if (phone.phoneCode) out.phoneCode = phone.phoneCode; }

    const li = /(?:https?:\/\/)?(?:www\.)?linkedin\.com\/in\/[A-Za-z0-9_%\-/.]+/i.exec(text);
    if (li) out.linkedin = li[0].replace(/[.,;)]+$/, "").replace(/^https?:\/\//i, "https://");
    const gh = /(?:https?:\/\/)?(?:www\.)?github\.com\/[A-Za-z0-9_%\-/.]+/i.exec(text);
    if (gh) out.github = gh[0].replace(/[.,;)]+$/, "").replace(/^https?:\/\//i, "https://");

    Object.assign(out, pickLocation(lines));

    const deg = pickDegree(lines);
    if (deg.degree) out.degree = deg.degree;
    const major = deg.line ? MAJOR_RE.exec(deg.line) : null;
    if (major) out.major = major[1];

    const sch = pickSchool(lines);
    if (sch.school) out.school = sch.school;

    if (deg.line) {
      const years = deg.line.match(/\b(?:19[89]\d|20[0-4]\d)\b/g);
      if (years && years.length) out.gradYear = years[years.length - 1];
      const mon = MONTH_RE.exec(deg.line);
      if (mon) out.gradMonth = MONTH_CANON[mon[1].slice(0, 3).toLowerCase()] || mon[1];
      const gpa = /\b(?:GPA|CGPA)\s*[:\-]?\s*([0-9]{1,2}(?:\.[0-9]{1,2})?)(?:\s*\/\s*([0-9]{1,3}))?/i.exec(deg.line);
      if (gpa) out.gpa = gpa[2] ? gpa[1] + "/" + gpa[2] : gpa[1];
    } else if (sch.line) {
      const years = sch.line.match(/\b(?:19[89]\d|20[0-4]\d)\b/g);
      if (years && years.length) out.gradYear = years[years.length - 1];
    }

    Object.assign(out, pickCurrentRole(lines));

    const years = pickYears(text);
    if (years) out.yearsExperience = years;

    const skills = pickSkills(lines);
    if (skills) out.skills = skills;

    return out;
  }

  const api = { parseResume };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else {
    const w = global && global.__OF ? global.__OF : (global.__OF = {});
    w.parseResume = parseResume;
  }
})(typeof self !== "undefined" ? self : globalThis);
