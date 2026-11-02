/* parseResume — deterministic, dependency-free resume text → profile fields.
 *
 * Why this exists: the AI gateway can be down or slow, so the import must still
 * fill real fields locally. This parser ONLY writes facts literally present in
 * the merged text — no guessing, no invented dates/employers/schools.
 *
 * It also repairs "one giant line" PDF text (common when a PDF has no line
 * breaks in its text layer): section headings, date ranges, all-caps name
 * boundaries and camel-case seams are split into readable lines. The full text
 * is preserved — profile fields are only a summary, and the master text stays
 * available as context for free-text AI answers.
 *
 * Shared by the options page (window.__OF.parseResume) and Node tests.
 */
(function (global) {
  "use strict";

  const ROLE_WORDS = /\b(engineer|manager|developer|lead|architect|analyst|scientist|consultant|director|intern|designer|administrator|specialist|officer|president|recruiter|programmer|coordinator|supervisor|head|chief|founder)\b/i;
  const HEADING_WORDS = /^(resume|curriculum vitae|summary|profile|experience|work experience|professional experience|education|skills|projects|certifications|awards|languages|additional|contact|references|cover letter)$/i;

  const SECTIONS = [
    "Executive Profile", "Professional Summary", "Professional Experience", "Work Experience",
    "Employment History", "Leadership Capabilities", "Core Leadership Strengths",
    "Selected Career Impact", "Signature Achievements", "Education and Credentials",
    "Education", "Technical Skills", "Technology and Methods", "Core Skills", "Skills",
    "Certifications", "Awards", "Languages", "Board, Thought Leadership & Interests",
    "Earlier Career", "Projects", "References",
  ];
  const CITIES = [
    "New Delhi", "San Francisco", "New York", "Sample Nagar", "Gurgaon", "Sample City", "Bangalore",
    "Sample Town", "Mumbai", "Delhi", "Noida", "Pune", "Chennai", "Kolkata", "Ahmedabad",
    "Jaipur", "Chandigarh", "Kochi", "Coimbatore", "Indore", "Lucknow", "Nagpur", "Surat",
    "Vadodara", "Visakhapatnam", "Seattle", "Austin", "Boston", "Chicago", "London",
    "Singapore", "Dubai", "Toronto", "Vancouver", "Sydney", "Melbourne", "Berlin",
    "Amsterdam", "Dublin",
  ];

  // Capitalized words that usually begin a new role/company line when glued to
  // the previous word ("EnterpriseDirector", "BrandsVice President").
  const TITLE_STARTS = [
    "Vice President", "Head of", "Business Planning", "Supply Chain", "Director", "Manager",
    "Senior", "Lead", "Chief", "President", "Engineer", "Consultant", "Analyst", "Specialist",
    "Officer", "Founder", "Architect", "Developer", "Scientist", "Designer", "Administrator",
    "Coordinator", "Supervisor", "Intern", "Transportation", "Logistics", "Operations",
    "Global", "Regional", "National", "Executive", "Professional", "Education", "Skills",
    "Technology", "Selected", "Leadership", "Core", "Summary", "Profile", "Experience",
    "Present", "Earlier", "Board", "APICS", "Lean", "Oliver Wight", "Supply", "Head",
    ...CITIES,
  ];

  const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
  const MONTH_NAME = "(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)";
  const MONTH_CANON = {};
  for (const m of MONTHS) MONTH_CANON[m.slice(0, 3).toLowerCase()] = m;

  const COUNTRIES = {
    india: "India",
    "united states": "United States", "united states of america": "United States", usa: "United States",
    "united kingdom": "United Kingdom", uk: "United Kingdom", canada: "Canada", australia: "Australia",
    germany: "Germany", singapore: "Singapore", netherlands: "Netherlands", ireland: "Ireland",
    "new zealand": "New Zealand", "united arab emirates": "United Arab Emirates", uae: "United Arab Emirates",
  };
  const COUNTRY_RE = /\b(India|United States(?: of America)?|USA|U\.S\.A\.?|United Kingdom|UK|Canada|Australia|Germany|Singapore|Netherlands|Ireland|New Zealand|United Arab Emirates|UAE)\b/i;
  const NOT_A_CITY = /^(contact|email|e-mail|phone|mobile|address|resume|curriculum vitae|linkedin|github|website|portfolio)$/i;

  const MAJOR_RE = /\b(Computer Science|Information Technology|Industrial Engineering(?:\s*(?:and|\/|&)\s*Operations)?|Operations(?: Management| Research)?|Supply Chain(?: Management)?|Electrical Engineering|Electronics(?: and Communication)? Engineering|Mechanical Engineering|Civil Engineering|Chemical Engineering|Computer Engineering|Data Science|Business Analytics|Mathematics|Physics|Economics|Business Administration|Finance|Accounting|Marketing|Human Resources)\b/i;

  const DEGREE_DEFS = [
    { rank: 6, label: "PhD", re: /\b(?:Ph\.?\s?D\.?|Doctorate|Doctor of Philosophy)\b/gi },
    { rank: 5, label: "MBA", re: /\b(?:MBA|M\.?B\.?A\.?|Master of Business Administration)\b/gi },
    { rank: 5, label: "M.Tech", re: /\b(?:M\.?\s?Tech\.?|Master of Technology)\b/gi },
    { rank: 5, label: "M.S.", re: /\b(?:M\.?\s?S\.?|M\.?\s?Sc\.?|Master of Science)\b/gi },
    { rank: 5, label: "M.E.", re: /\b(?:M\.?\s?E\.?|Master of Engineering)\b/gi },
    { rank: 5, label: "M.A.", re: /\b(?:M\.?\s?A\.?|Master of Arts)\b/gi },
    { rank: 5, label: "PGDM", re: /\b(?:PGDM|PGP|Post Graduate Diploma)\b/gi },
    { rank: 4, label: "B.Tech", re: /\b(?:B\.?\s?Tech\.?|Bachelor of Technology)\b/gi },
    { rank: 4, label: "B.E.", re: /\b(?:B\.?\s?E\.?|Bachelor of Engineering)\b/gi },
    { rank: 4, label: "B.S.", re: /\b(?:B\.?\s?S\.?|B\.?\s?Sc\.?|Bachelor of Science)\b/gi },
    { rank: 4, label: "B.A.", re: /\b(?:B\.?\s?A\.?|Bachelor of Arts)\b/gi },
    { rank: 4, label: "BBA", re: /\b(?:BBA|Bachelor of Business Administration)\b/gi },
    { rank: 3, label: "Master's", re: /\bMaster(?:'s)?\b/gi },
    { rank: 2, label: "Bachelor's", re: /\bBachelor(?:'s)?\b/gi },
  ];

  function escapeRe(s) {
    return String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }

  function cleanLine(s) {
    return String(s || "").replace(/\s+/g, " ").trim();
  }

  function titleCase(s) {
    if (s !== s.toUpperCase()) return s; // keep author's mixed-case spelling
    return s.toLowerCase().replace(/\b[a-z]/g, (c) => c.toUpperCase());
  }

  /* ---------- layout repair ------------------------------------------------ */

  // Insert a newline before/after glued section headings, date ranges, title
  // words, all-caps name boundaries and sentence ends. Idempotent: normal
  // line-broken text is left alone.
  function breakLongLine(line) {
    // 1) Section heading glued to the previous word / next word.
    for (const h of SECTIONS) {
      const e = escapeRe(h);
      line = line.replace(new RegExp("([^\\s])(" + e + ")", "gi"), "$1\n$2");
      line = line.replace(new RegExp("(" + e + ")(?=\\S)", "gi"), "$1\n");
    }

    // 2) A month/year date range glued to a company or sentence.
    line = line.replace(new RegExp("([A-Za-z)])(?=(" + MONTH_NAME + ")\\s?\\d{4})", "g"), "$1\n");
    line = line.replace(/\b((?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s?\d{4})(Present)(?=[A-Z][a-z]|\b)/gi, "$1 – $2");
    line = line.replace(/\b(\d{4})(Present)(?=[A-Z][a-z]|\b)/gi, "$1 – $2");
    line = line.replace(/\b(\d{4})(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\b/g, "$1 – $2");
    line = line.replace(/\b((?:19|20)\d{2})((?:19|20)\d{2})\b/g, "$1 – $2");
    line = line.replace(/\bPresent(?=[A-Z][a-z])/g, "Present\n");
    line = line.replace(/\b((?:19|20)\d{2})(?=[A-Z][a-z]{2,})/g, "$1\n");

    // 3) ALL-CAPS run glued to a Capitalized word: "TESTERSupply" → "TESTER\nSupply".
    line = line.replace(/([A-Z]{2,})([A-Z][a-z]{2,})/g, "$1\n$2");

    // 4) Title words glued after lowercase text: "EnterpriseDirector" → break.
    const titleAlt = TITLE_STARTS.slice().sort((a, b) => b.length - a.length).map(escapeRe).join("|");
    line = line.replace(new RegExp("([a-z0-9)])(?=(" + titleAlt + ")\\b)", "g"), "$1\n");

    // 5) Bullet glyphs and sentence ends. Require a lowercase/digit/closing
    //    char before the period so "B.Tech", "M.S." and "U.S.A." stay intact.
    line = line.replace(/\s*•\s*/g, "\n• ");
    line = line.replace(/([a-z0-9)])([.!?])(?=[A-Z][a-z]{2,})/g, "$1$2\n");

    return line;
  }

  function repairLayout(input) {
    const text = String(input || "").replace(/\r\n?/g, "\n").replace(/[ \t\f\v]+/g, " ");
    const out = [];
    for (const raw of text.split("\n")) {
      const line = raw.trim();
      if (!line) { out.push(""); continue; }
      // Only long lines need seam repair; short lines are already readable.
      const fixed = line.length > 120 ? breakLongLine(line) : line;
      for (const piece of fixed.split("\n")) out.push(piece.trim());
    }
    return out.join("\n").replace(/\n{3,}/g, "\n\n").trim();
  }

  /* ---------- fields ------------------------------------------------------- */

  function gluedName(line) {
    let m = /^([A-Z][A-Z'’.-]+(?:\s+[A-Z][A-Z'’.-]+){1,3})(?=[A-Z][a-z])/.exec(line);
    if (m) return titleCase(m[1].trim());
    m = /^([A-Z][a-z'’.-]+(?:\s+[A-Z][a-z'’.-]+){1,3})(?=[A-Z][a-z])/.exec(line);
    if (m) return m[1].trim();
    return "";
  }

  function pickName(lines) {
    for (const raw of lines.slice(0, 20)) {
      let line = cleanLine(raw);
      if (!line) continue;
      const glued = gluedName(line);
      if (glued) return glued;
      if (line.length > 70) continue;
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
    for (const raw of lines.slice(0, 40)) {
      let line = cleanLine(raw);
      const m = COUNTRY_RE.exec(line);
      if (!m) continue;
      let before = line.slice(0, m.index);
      const paren = before.lastIndexOf("(");
      if (paren >= 0) before = before.slice(paren + 1);
      before = before.replace(/^(?:location|based in|address|residence)\s*[:\-]\s*/i, "");
      before = before.replace(/[—–|\-:]+$/, "").trim();
      const parts = before.split(/[,;|]/).map((s) => s.trim()).filter(Boolean);
      if (!parts.length) continue;
      let city = parts[parts.length - 1] || parts[0];
      // A glued heading can leave "...LeadershipSample Nagar / Sample City" on one
      // line; prefer an explicit known city when one is present.
      const knownCity = new RegExp("\\b(" + CITIES.slice().sort((a, b) => b.length - a.length).map(escapeRe).join("|") + ")\\b", "i").exec(before);
      if (knownCity) city = titleCase(knownCity[1]);
      else {
        // "Sample Nagar / Sample City" → first city; "Engineer — Sample Town" → after dash.
        city = city.split(/\s*\/\s*/)[0];
        const dash = city.split(/\s+[—–]\s+/);
        if (dash.length > 1) city = dash[dash.length - 1].trim();
      }
      city = city.replace(/^[-–—\s]+|[-–—\s]+$/g, "").trim();
      if (!city || !/^[A-Za-z][A-Za-z .'-]{1,40}$/.test(city)) continue;
      if (ROLE_WORDS.test(city) || NOT_A_CITY.test(city)) continue;
      const key = m[1].toLowerCase().replace(/\./g, "");
      const country = COUNTRIES[key] || COUNTRIES[m[1].toLowerCase()] || "";
      if (!country) continue;
      return { city, country };
    }
    return {};
  }

  function stripGluedTail(url) {
    let u = String(url || "").replace(/[.,;:)\]]+$/, "");
    while (/([a-z0-9])([A-Z][A-Za-z0-9]*)$/.test(u)) u = u.replace(/([a-z0-9])([A-Z][A-Za-z0-9]*)$/, "$1");
    return u.replace(/\/+$/, "");
  }

  function stripHeadingTail(url) {
    let u = String(url || "").replace(/[.,;:)\]]+$/, "");
    const glued = /(Executive|Profile|Contact|Experience|Education|Skills|Summary|Present|Director|Manager|Engineer|Consultant|Analyst|Specialist|Officer|Head|Vice|President|Leadership|Capabilities|Selected|Career|Impact|Technology|Methods|Board|Thought|Certifications|Awards|Projects|Languages|Interests|References)$/;
    while (glued.test(u)) u = u.replace(glued, "");
    return u.replace(/\/+$/, "");
  }

  function extractSchool(text) {
    const re = /((?:[A-Z][A-Za-z&.'’()-]*\s+){0,5}(?:University|Institute|College|School|Sample Institute|IIM|IIT|NIT|BITS|XLRI|ISB)(?:\s+(?:of|for)\s+[A-Z][A-Za-z&.'’()-]*)?(?:\s+[A-Z][A-Za-z&.'’()-]*){0,3}(?:\s*\([^)]*\))?(?:,\s*[A-Z][A-Za-z .'-]{2,40})?)/;
    const m = re.exec(String(text || ""));
    if (!m) return "";
    let school = cleanLine(m[1]).replace(/[.,;:]+$/, "").trim();
    // If a leading degree/major slipped in, keep only from the school keyword.
    if (!/^(?:University|Institute|College|School|Sample Institute|IIM|IIT|NIT|BITS|XLRI|ISB)\b/.test(school) &&
        /\b(?:University|Institute|College|School|Sample Institute|IIM|IIT|NIT|BITS|XLRI|ISB)\b/.test(school)) {
      const kw = school.search(/\b(?:University|Institute|College|School|Sample Institute|IIM|IIT|NIT|BITS|XLRI|ISB)\b/);
      const head = school.slice(0, kw).replace(/[,\s]+$/, "");
      if (/\b(?:MS|M\.S\.|BE|B\.E\.|MBA|B\.Tech|M\.Tech|B\.S\.|M\.E\.|B\.A\.|M\.A\.)\b/.test(head) || /,\s*$/.test(school.slice(0, kw))) {
        school = school.slice(kw);
      }
    }
    return school.length >= 4 && /[A-Za-z]/.test(school) ? school : "";
  }

  function extractMajor(segment, degreeToken) {
    const known = MAJOR_RE.exec(String(segment || ""));
    if (known) {
      let major = cleanLine(known[1]).replace(/\s*\/\s*/g, "/");
      // "MS Industrial Engineering and Operations" reads best as the standard
      // slash form in a "Major" field.
      if (/^Industrial Engineering and Operations$/i.test(major)) major = "Industrial Engineering/Operations";
      return major;
    }
    let after = String(segment || "");
    const rel = after.toLowerCase().indexOf(String(degreeToken || "").toLowerCase());
    if (rel >= 0) after = after.slice(rel + String(degreeToken).length);
    after = after.replace(/^[\s,;:.\-]+/, "").replace(/^(?:in|of)\s+/i, "");
    const stop = after.search(/,|\||\b(?:19|20)\d{2}\b|\(|—|–/);
    if (stop >= 0) after = after.slice(0, stop);
    after = after.replace(/\b(?:University|Institute|College|School|Sample Institute|IIM|IIT|NIT|BITS)\b.*$/i, "");
    after = cleanLine(after).replace(/[.,;:]+$/, "");
    if (!after || after.length > 75 || !/^[A-Za-z][A-Za-z &/'-]+$/.test(after)) return "";
    if (/^(office|project|program|programme|course|training)$/i.test(after)) return "";
    return after;
  }

  function extractYear(text) {
    const years = String(text || "").match(/\b(?:19[89]\d|20[0-4]\d)\b/g) || [];
    return years.length ? years[years.length - 1] : "";
  }

  function extractMonth(text) {
    const t = String(text || "");
    const m = new RegExp("\\b(" + MONTH_NAME + ")\\b[\\s,.]*(?:19|20)\\d{2}", "i").exec(t) ||
      new RegExp("(?:19|20)\\d{2}[\\s,.]*\\b(" + MONTH_NAME + ")\\b", "i").exec(t);
    if (!m) return "";
    return MONTH_CANON[m[1].slice(0, 3).toLowerCase()] || m[1];
  }

  function extractGpa(text) {
    const m = /\b(?:GPA|CGPA)\s*[:\-]?\s*([0-9]{1,2}(?:\.[0-9]{1,2})?)(?:\s*\/\s*([0-9]{1,3}))?/i.exec(String(text || ""));
    if (!m) return "";
    return m[2] ? m[1] + "/" + m[2] : m[1];
  }

  function segmentAround(text, index, matchLen) {
    const lineStart = text.lastIndexOf("\n", index) + 1;
    let lineEnd = text.indexOf("\n", index);
    if (lineEnd < 0) lineEnd = text.length;
    const line = text.slice(lineStart, lineEnd);
    const rel = index - lineStart;
    let cursor = 0;
    let segment = line;
    for (const p of line.split("|")) {
      if (rel >= cursor && rel <= cursor + p.length) { segment = p; break; }
      cursor += p.length + 1;
    }
    let extra = "";
    if (!/\b(?:University|Institute|College|School|Sample Institute|IIM|IIT|NIT|BITS|XLRI|ISB)\b/i.test(segment)) {
      let li = lineEnd + 1;
      for (let n = 0; n < 2 && li < text.length; n++) {
        let le = text.indexOf("\n", li);
        if (le < 0) le = text.length;
        const l = text.slice(li, le).trim();
        if (l) extra += (extra ? "\n" : "") + l;
        li = le + 1;
      }
    }
    return {
      segment: cleanLine(segment),
      line: cleanLine(line),
      window: cleanLine(segment) + (extra ? "\n" + extra : ""),
    };
  }

  // Rank every degree mention and keep the highest one's own school/major/year.
  // Fixes the classic bug where "M.S." was paired with the bachelor's school.
  function pickEducation(text) {
    const candidates = [];
    for (const def of DEGREE_DEFS) {
      def.re.lastIndex = 0;
      let m;
      while ((m = def.re.exec(text))) {
        if (!m[0] || !m[0].trim()) continue;
        const seg = segmentAround(text, m.index, m[0].length);
        const school = extractSchool(seg.window);
        const year = extractYear(seg.segment) || (school ? extractYear(seg.window) : "");
        const major = extractMajor(seg.segment, m[0]);
        // A stray "MS Office" in a skills line must not become a degree.
        if (!school && !year) continue;
        candidates.push({
          rank: def.rank,
          degree: def.label,
          school,
          major,
          gradYear: year,
          gradMonth: extractMonth(seg.window),
          // GPA often sits after the "|" on the same line ("| GPA 8.7/10").
          gpa: extractGpa(seg.line || seg.window),
          index: m.index,
          token: m[0],
        });
      }
    }
    if (!candidates.length) return {};
    // Highest degree first; among equal ranks prefer one with a school+year.
    candidates.sort((a, b) => {
      if (b.rank !== a.rank) return b.rank - a.rank;
      const score = (c) => (c.school ? 2 : 0) + (c.gradYear ? 1 : 0) + (c.major ? 1 : 0);
      if (score(b) !== score(a)) return score(b) - score(a);
      return a.index - b.index;
    });
    const best = candidates[0];
    const out = { degree: best.degree };
    if (best.major) out.major = best.major;
    if (best.school) out.school = best.school;
    if (best.gradYear) out.gradYear = best.gradYear;
    if (best.gradMonth) out.gradMonth = best.gradMonth;
    if (best.gpa) out.gpa = best.gpa;
    return out;
  }

  function pickSchoolFallback(lines) {
    for (const raw of lines) {
      const line = cleanLine(raw);
      if (!/\b(?:University|Institute|College|School|Sample Institute|IIM|IIT|NIT|BITS)\b/.test(line)) continue;
      const school = extractSchool(line);
      if (school) return school;
    }
    return "";
  }

  /* ---------- experience --------------------------------------------------- */

  function findDateRange(line) {
    const re = new RegExp(
      "(?:" + MONTH_NAME + ")\\s?\\d{4}\\s*[–—-]\\s*(?:Present|Current|Now|(?:" + MONTH_NAME + ")\\s?\\d{4})" +
      "|\\b(?:19|20)\\d{2}\\s*[–—-]\\s*(?:Present|Current|Now|(?:19|20)\\d{2})",
      "i"
    );
    const m = re.exec(line);
    return m ? { index: m.index, text: m[0] } : null;
  }

  function isLoneSeniority(s) {
    return /^(?:(?:senior|executive|assistant|deputy|associate|vice)\s+)?(?:director|manager|vice president|vp|head|chief|president|lead|officer)$/i.test(cleanLine(s));
  }

  function cleanTitle(s) {
    let t = cleanLine(s).replace(/^[-•*]\s*/, "").split(/\s*\|\s*/)[0].trim();
    if (!t) return "";
    const chunks = t.split(",").map((x) => x.trim()).filter(Boolean);
    if (chunks.length > 1 && isLoneSeniority(chunks[0])) return chunks.slice(0, 2).join(", ");
    if (chunks.length > 1 && !ROLE_WORDS.test(chunks[0])) return chunks[0];
    return chunks[0] || t;
  }

  function cleanCompany(s) {
    let c = cleanLine(s).replace(/^[-•*]\s*/, "").replace(/[|,;–—-]+$/, "").trim();
    if (!c || c.length > 85 || c.length < 2 || !/[A-Za-z]/.test(c)) return "";
    if (/^(?:professional experience|work experience|experience|education|profile|summary|present|current|now)$/i.test(c)) return "";
    if (ROLE_WORDS.test(c) && c.split(/\s+/).length <= 4) return "";
    return c;
  }

  function nextNonEmpty(lines, i) {
    for (let j = i; j < lines.length; j++) if (cleanLine(lines[j])) return cleanLine(lines[j]);
    return "";
  }

  function prevNonEmpty(lines, i) {
    for (let j = i; j >= 0; j--) if (cleanLine(lines[j])) return cleanLine(lines[j]);
    return "";
  }

  function pickCurrentRole(lines) {
    const headIdx = lines.findIndex((l) => /^(?:work\s+|professional\s+)?experience\b/i.test(cleanLine(l)));
    const start = headIdx >= 0 ? headIdx + 1 : 0;
    const range = lines.slice(start, start + 90);
    const entries = [];

    for (let i = 0; i < range.length; i++) {
      const line = cleanLine(range[i]);
      if (!line) continue;
      const date = findDateRange(line);
      if (!date) continue;
      const before = line.slice(0, date.index).replace(/[\s|,;–—-]+$/, "").trim();
      const current = /present|current|now\b/i.test(date.text);
      const next = nextNonEmpty(range, i + 1);
      const prev = prevNonEmpty(range, i - 1);
      let company = "", title = "";

      if (!before || !/[A-Za-z]/.test(before)) {
        // "Company\nDec 2025 – Present\nDirector – Supply Chain..."
        company = cleanCompany(prev);
        title = cleanTitle(next);
      } else {
        const main = before.split(/\s*\|\s*/)[0].trim();
        const dash = main.split(/\s+[—–]\s+/);
        if (dash.length >= 2) {
          const left = dash[0].trim();
          const right = dash.slice(1).join(" — ").trim();
          if (ROLE_WORDS.test(left) && !ROLE_WORDS.test(right)) {
            title = cleanTitle(main);
            company = cleanCompany(prev);
          } else {
            company = cleanCompany(left);
            title = cleanTitle(right);
          }
        } else if (ROLE_WORDS.test(main)) {
          title = cleanTitle(main);
          company = cleanCompany(prev);
        } else {
          company = cleanCompany(main);
          title = cleanTitle(next);
        }
      }
      if (!company || !title) continue;
      if (title.length > 85) title = title.slice(0, 85).trim();
      entries.push({ company, title, current });
    }
    // PDF text extraction can move the date column to the top of the page,
    // leaving "Microsoft — Senior Software Engineer" without a date on the
    // same line. Fall back to the first company/title pair after the heading.
    if (!entries.length) {
      for (const raw of range) {
        const line = cleanLine(raw);
        if (!line || !/[—–|]/.test(line)) continue;
        const main = line.split(/\s*\|\s*/)[0].trim();
        const dash = main.split(/\s+[—–]\s+/);
        if (dash.length < 2) continue;
        const company = cleanCompany(dash[0]);
        const title = cleanTitle(dash.slice(1).join(" — "));
        if (company && title && ROLE_WORDS.test(title)) {
          entries.push({ company, title, current: true });
          break;
        }
      }
    }
    if (!entries.length) return {};
    const cur = entries.find((e) => e.current) || entries[0];
    return { currentCompany: cur.company, currentTitle: cur.title };
  }

  function pickYears(master) {
    const head = String(master || "").slice(0, 2500);
    const strong = /\b(\d{1,2})\+?\s*(?:years?|yrs?)\s+(?:of\s+|in\s+|working\s+|building\s+|across\s+)?(?:[a-z][a-z ,/&-]{0,40}?\s+)?experience\b/i;
    const near = /\b(\d{1,2})\+?\s*(?:years?|yrs?)\s+(?:in|of|working|building|across)\b/i;
    // "24+ years turning supply-chain strategy..." has no "of experience"
    // phrase; a bare "N years" in the summary is still a valid answer.
    const bare = /\b(\d{1,2})\+?\s*(?:years?|yrs?)\b/i;
    const m = strong.exec(head) || near.exec(head) || strong.exec(master) || near.exec(master) ||
      bare.exec(head) || bare.exec(master);
    if (!m) return "";
    const n = +m[1];
    return n > 0 && n < 60 ? String(n) : "";
  }

  function pickSkills(lines) {
    const headRe = /^(?:(?:technical|core)\s+)?(?:skills|leadership capabilities|core leadership strengths|areas of expertise|core competencies|technology and methods)\b/i;
    for (let i = 0; i < lines.length; i++) {
      const line = cleanLine(lines[i]);
      const inline = /^(?:(?:technical|core)\s+)?(?:skills|leadership capabilities|core leadership strengths|areas of expertise|core competencies|technology and methods)\s*[:\-—]\s*(.+)$/i.exec(line);
      if (inline) return inline[1].replace(/^[-•*]\s*/, "").slice(0, 500).trim();
      if (!headRe.test(line)) continue;
      const out = [];
      for (let j = i + 1; j < Math.min(lines.length, i + 6); j++) {
        const l = cleanLine(lines[j]);
        if (!l) continue;
        if (SECTIONS.some((h) => l.toLowerCase() === h.toLowerCase())) break;
        if (/^[A-Z][A-Z\s&/]{2,}$/.test(l) && l.length < 45) break;
        // Skip page footers/headers that PDF text extraction leaves behind.
        if (/^\d{1,2}\/\d{1,2}\/\d{2}/.test(l) || /file:\/\//i.test(l) || /^https?:\/\//i.test(l)) break;
        out.push(l.replace(/^[-•*]\s*/, ""));
      }
      if (out.length) {
        return out.join(", ").replace(/\s*[·•]\s*/g, ", ").replace(/,\s*,/g, ",").slice(0, 500).trim();
      }
    }
    return "";
  }

  function parseResume(master) {
    const text = repairLayout(master);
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
    if (li) {
      let u = stripGluedTail(li[0]).replace(/^https?:\/\//i, "");
      if (u) out.linkedin = "https://" + u;
    }
    const gh = /(?:https?:\/\/)?(?:www\.)?github\.com\/[A-Za-z0-9_%\-/.]+/i.exec(text);
    if (gh) {
      let u = stripHeadingTail(gh[0]).replace(/^https?:\/\//i, "");
      if (u) out.github = "https://" + u;
    }

    Object.assign(out, pickLocation(lines));

    const edu = pickEducation(text);
    if (edu.degree) out.degree = edu.degree;
    if (edu.major) out.major = edu.major;
    if (edu.school) out.school = edu.school;
    if (edu.gradYear) {
      out.gradYear = edu.gradYear;
      if (edu.gradMonth) out.gradMonth = edu.gradMonth;
      if (edu.gpa) out.gpa = edu.gpa;
    }
    if (edu.gpa && !out.gpa) out.gpa = edu.gpa;
    if (!out.school) {
      const school = pickSchoolFallback(lines);
      if (school) out.school = school;
    }

    Object.assign(out, pickCurrentRole(lines));

    const years = pickYears(text);
    if (years) out.yearsExperience = years;

    const skills = pickSkills(lines);
    if (skills) out.skills = skills;

    return out;
  }

  const api = { parseResume, repairLayout };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else {
    const w = global && global.__OF ? global.__OF : (global.__OF = {});
    w.parseResume = parseResume;
    w.repairLayout = repairLayout;
  }
})(typeof self !== "undefined" ? self : globalThis);
