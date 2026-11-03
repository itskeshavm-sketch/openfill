/* OpenFill — assistant helpers (no DOM, no chrome).
 *
 * Pure functions shared by the Options assistant tab and Node tests:
 *   - deterministic profile-gap questions (works with no AI call)
 *   - compact context built from the profile, structured history and the
 *     merged resume text the user uploaded
 *   - strict parsing/validation of the assistant's JSON reply
 *   - date normalization for the forms OpenFill fills
 *
 * The assistant may update profile/history fields the user explicitly states
 * in chat or that are already present in the resume. It must never infer EEO
 * fields, and work authorization only changes when the user says so.
 */
(function (global) {
  "use strict";

  const PROFILE_LABELS = {
    firstName: "First name",
    lastName: "Last name",
    fullName: "Full name",
    preferredName: "Preferred name",
    email: "Email",
    phone: "Phone number",
    phoneCode: "Phone country code",
    birthday: "Date of birth",
    address1: "Address",
    address2: "Address line 2",
    city: "City",
    state: "State / province",
    zip: "Postal code",
    country: "Country",
    linkedin: "LinkedIn",
    github: "GitHub",
    portfolio: "Portfolio",
    website: "Website",
    school: "School",
    degree: "Highest degree",
    major: "Major",
    gradYear: "Graduation year",
    gradMonth: "Graduation month",
    gpa: "GPA",
    currentCompany: "Current company",
    currentTitle: "Current role",
    yearsExperience: "Years of experience",
    skills: "Skills",
    expectedCtc: "Expected CTC",
    currentCtc: "Current CTC",
    workCountries: "Countries authorized to work in",
    sponsorship: "Needs sponsorship",
    gender: "Gender",
    ethnicity: "Ethnicity",
    veteran: "Veteran status",
    disability: "Disability status",
  };

  // The assistant may only write these keys. EEO is deliberately absent;
  // resumeText is managed by the resume importer, not the chat.
  const AI_PROFILE_KEYS = new Set([
    "firstName", "lastName", "fullName", "preferredName", "email", "phone",
    "phoneCode", "birthday", "address1", "address2", "city", "state", "zip",
    "country", "linkedin", "github", "portfolio", "website", "school", "degree",
    "major", "gradYear", "gradMonth", "gpa", "currentCompany", "currentTitle",
    "yearsExperience", "skills", "expectedCtc", "currentCtc",
    "workCountries", "sponsorship",
  ]);

  const PROFILE_KEY_ALIASES = {
    dateofbirth: "birthday", dob: "birthday", birthdate: "birthday",
    phonenumber: "phone", mobile: "phone", mobilenumber: "phone",
    phonecountrycode: "phoneCode", countrycode: "phoneCode",
    currentrole: "currentTitle", jobtitle: "currentTitle", title: "currentTitle",
    currentemployer: "currentCompany", employer: "currentCompany", company: "currentCompany",
    schoolname: "school", university: "school", college: "school",
    highestdegree: "degree", fieldofstudy: "major", field: "major",
    graduationyear: "gradYear", gradyear: "gradYear", passingyear: "gradYear",
    graduationmonth: "gradMonth", gpa: "gpa", cgpa: "gpa",
    years: "yearsExperience", yearsofexperience: "yearsExperience",
    expectedctc: "expectedCtc", expectedcompensation: "expectedCtc",
    currentctc: "currentCtc", currentcompensation: "currentCtc",
    workauthorization: "workCountries", authorizedcountries: "workCountries",
    linkedinurl: "linkedin", githuburl: "github", websiteurl: "website",
    personalwebsite: "website", portfoliourl: "portfolio",
  };

  const WORK_KEYS = ["company", "title", "start", "end", "summary"];
  const EDU_KEYS = ["school", "degree", "major", "startYear", "endYear", "gpa"];
  const WORK_ALIASES = { role: "title", position: "title", employer: "company", from: "start", to: "end", description: "summary", contributions: "summary" };
  const EDU_ALIASES = { university: "school", college: "school", field: "major", fieldofstudy: "major", from: "startYear", start: "startYear", to: "endYear", end: "endYear", graduationyear: "endYear", year: "endYear", cgpa: "gpa" };

  const MONTHS = {
    jan: "Jan", feb: "Feb", mar: "Mar", apr: "Apr", may: "May", jun: "Jun",
    jul: "Jul", aug: "Aug", sep: "Sep", oct: "Oct", nov: "Nov", dec: "Dec",
  };

  function s(v) {
    return String(v == null ? "" : v).trim();
  }

  function normKey(v) {
    return s(v).toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  }

  // ---- learned/custom profile fields ----------------------------------------
  // A fact the user states in chat that has no built-in schema key (notice
  // period, LinkedIn headline, …) becomes a custom profile field. The model
  // returns {label, value}; keys are derived here so it can never invent an
  // arbitrary profile property. Values live under profile.custom_<slug> and
  // the label/definition lives in profile.customFields.
  const CUSTOM_PREFIX = "custom_";

  function normLabel(v) {
    return s(v)
      .toLowerCase()
      .normalize("NFKD")
      .replace(/[\u2018\u2019\u201b\u02bc`]/g, "'")
      .replace(/[\u2013\u2014\u2212\u2012]/g, "-")
      .replace(/\s+/g, " ")
      .replace(/[^\w /-]/g, "")
      .trim();
  }

  function cleanCustomLabel(v) {
    return s(v)
      .replace(/\s*\((?:not in profile|optional|required|if any|if applicable|if different)\)\s*$/i, "")
      .replace(/\s*\*\s*$/, "")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 80);
  }

  // These are never reusable candidate facts: legal/consent answers, account
  // controls, references/managers (other people), and EEO/work authorization.
  const CUSTOM_BLOCK = /\b(?:consent|terms|privacy|agreement|acknowledg\w*|signature|captcha|recaptcha|password|username|login|sign\s*in|search|keyword|filter|sort|newsletter|subscribe|reference|referrer|manager|supervisor|emergency\s+contact|hiring\s+manager|recruiter|gender|sex|ethnicity|race|veteran|disability|sponsor\w*|work\s+authoriz\w*|authorized\s+to\s+work|work\s+permit|visa|cover\s+letter)\b/i;

  const BUILTIN_LABELS = new Set(
    Object.values(PROFILE_LABELS).map((v) => normLabel(v))
  );

  function customSlug(label) {
    return normLabel(cleanCustomLabel(label))
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .slice(0, 48);
  }

  // Sanitize the assistant's customFields array. Existing definitions are
  // reused by label so an update keeps the same key the site already learned.
  function cleanCustomFields(raw, opts = {}) {
    const existing = Array.isArray(opts.existing) ? opts.existing : [];
    const byLabel = new Map();
    for (const f of existing) {
      if (f && f.key && f.label) byLabel.set(normLabel(f.label), f.key);
    }
    const out = [];
    const seenLabels = new Set();
    const seenKeys = new Set();
    for (const item of (Array.isArray(raw) ? raw : []).slice(0, 20)) {
      if (!item || typeof item !== "object") continue;
      const label = cleanCustomLabel(item.label || item.name || item.field);
      const n = normLabel(label);
      if (!n || n.length < 2) continue;
      if (CUSTOM_BLOCK.test(label)) continue;
      if (BUILTIN_LABELS.has(n)) continue;
      if (seenLabels.has(n)) continue;
      const value = trimTo(item.value, 600);
      if (!value) continue;
      let key = s(item.key);
      if (!/^custom_[a-z0-9_]+$/.test(key)) key = "";
      if (!key) key = byLabel.get(n) || "";
      if (!key) key = CUSTOM_PREFIX + customSlug(label);
      if (!key || key === CUSTOM_PREFIX) continue;
      const base = key;
      let i = 2;
      while (seenKeys.has(key)) key = base + "_" + i++;
      seenKeys.add(key);
      seenLabels.add(n);
      out.push({ key, label, value, cat: "custom", type: "text" });
    }
    return out;
  }

  function monthFromToken(token) {
    const k = normKey(token).slice(0, 3);
    return MONTHS[k] || "";
  }

  function pad2(n) {
    return String(n).padStart(2, "0");
  }

  // "1817-05", "May 1817", "1817 May", "decmer 1819", "Dec2025" -> "May 1817" / "Dec 1819" / "Dec 2025"
  function normalizeMonthYear(value) {
    let v = s(value);
    if (!v) return "";
    if (/^(present|current|now|ongoing)$/i.test(v)) return "Present";

    let m = v.match(/^(\d{4})[\/.\-](\d{1,2})(?:[\/.\-]\d{1,2})?$/);
    if (m) {
      const mon = MONTHS[["jan","feb","mar","apr","may","jun","jul","aug","sep","oct","nov","dec"][Number(m[2]) - 1]];
      if (mon) return mon + " " + m[1];
    }

    m = v.match(/^(\d{1,2})[\/.\-](\d{4})$/);
    if (m) {
      const mon = MONTHS[["jan","feb","mar","apr","may","jun","jul","aug","sep","oct","nov","dec"][Number(m[1]) - 1]];
      if (mon) return mon + " " + m[2];
    }

    // Month name first, then year. Accept common typos by using the first
    // three letters ("decmer" -> Dec) — the same tolerance the resume parser
    // has for glued PDF text.
    m = v.match(/\b([a-z]{3,10})(\d{4})\b/i);
    if (m) {
      const mon = monthFromToken(m[1]);
      if (mon) return mon + " " + m[2];
    }

    m = v.match(/\b([a-z]{3,10})\b[^a-z0-9]{0,5}\b(\d{4})\b/i);
    if (m) {
      const mon = monthFromToken(m[1]);
      if (mon) return mon + " " + m[2];
    }

    m = v.match(/\b(\d{4})\b[^a-z0-9]{0,5}\b([a-z]{3,10})\b/i);
    if (m) {
      const mon = monthFromToken(m[2]);
      if (mon) return mon + " " + m[1];
    }

    m = v.match(/\b(\d{4})\b/);
    if (m) return m[1];
    return v;
  }

  function normalizeYear(value) {
    const m = s(value).match(/\b(\d{4})\b/);
    return m ? m[1] : s(value);
  }

  // Accept ISO, US and "14 May 1817" / "May 14, 1817" birthday spellings.
  function normalizeBirthday(value) {
    let v = s(value);
    if (!v) return "";
    let m = v.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
    if (m) return pad2(m[2]) + "/" + pad2(m[3]) + "/" + m[1];
    m = v.match(/^(\d{1,2})[\/.\-](\d{1,2})[\/.\-](\d{4})$/);
    if (m) return pad2(m[1]) + "/" + pad2(m[2]) + "/" + m[3];
    m = v.match(/\b(\d{1,2})\b[^a-z0-9]{0,4}\b([a-z]{3,10})\b[^a-z0-9]{0,4}\b(\d{4})\b/i);
    if (m) {
      const mon = monthFromToken(m[2]);
      if (mon) return pad2(Object.keys(MONTHS).indexOf(mon.toLowerCase()) + 1) + "/" + pad2(m[1]) + "/" + m[3];
    }
    m = v.match(/\b([a-z]{3,10})\b[^a-z0-9]{0,4}\b(\d{1,2})\b[^a-z0-9]{0,4}\b(\d{4})\b/i);
    if (m) {
      const mon = monthFromToken(m[1]);
      if (mon) return pad2(Object.keys(MONTHS).indexOf(mon.toLowerCase()) + 1) + "/" + pad2(m[2]) + "/" + m[3];
    }
    return v;
  }

  function trimTo(v, max) {
    return s(v).slice(0, max);
  }

  // Work authorization is a legal answer, so the assistant may only change it
  // when the user explicitly talks about authorization, sponsorship, visas or
  // citizenship. A location mentioned in chat must not move these fields.
  function workAuthStated(text) {
    return /\b(?:authoriz(?:ed|ation)|authoris(?:ed|ation)|sponsor\w*|visa\w*|work\s+permit|green\s+card|permanent\s+resident|citizen\w*|h-?1b|right\s+to\s+work|eligible\s+to\s+work|(?:can|able)\s+work)\b/i.test(s(text));
  }

  function cleanProfilePatch(raw) {
    const out = {};
    if (!raw || typeof raw !== "object") return out;
    for (const original of Object.keys(raw)) {
      const nk = normKey(original);
      const key = PROFILE_KEY_ALIASES[nk] || original;
      if (!AI_PROFILE_KEYS.has(key)) continue;
      let value = s(raw[original]);
      if (key === "birthday") value = normalizeBirthday(value).slice(0, 10);
      else value = trimTo(value, 600);
      if (!value) continue;
      if (key === "phoneCode" && !/^\+/.test(value)) value = "+" + value.replace(/^\+*/, "");
      out[key] = value;
    }
    return out;
  }

  function cleanHistoryItem(raw, kind) {
    if (!raw || typeof raw !== "object") return null;
    const aliases = kind === "work" ? WORK_ALIASES : EDU_ALIASES;
    const allowed = kind === "work" ? WORK_KEYS : EDU_KEYS;
    const out = {};
    for (const original of Object.keys(raw)) {
      const nk = normKey(original);
      const key = aliases[nk] || original;
      if (!allowed.includes(key)) continue;
      let value = trimTo(raw[original], key === "summary" ? 600 : key === "school" ? 120 : 85);
      if (!value) continue;
      if (kind === "work" && (key === "start" || key === "end")) value = normalizeMonthYear(value);
      if (kind === "education" && (key === "startYear" || key === "endYear")) value = normalizeYear(value);
      out[key] = value;
    }
    if (!Object.keys(out).length) return null;
    if (kind === "work" && !out.company && !out.title && !out.start && !out.end) return null;
    if (kind === "education" && !out.school && !out.degree && !out.startYear && !out.endYear) return null;
    return out;
  }

  function cleanHistoryList(raw, kind, max) {
    return (Array.isArray(raw) ? raw : []).slice(0, max).map((x) => cleanHistoryItem(x, kind)).filter(Boolean);
  }

  function parseJsonLoose(text) {
    const v = s(text);
    if (!v) return null;
    try { return JSON.parse(v); } catch {}
    const fenced = v.match(/```(?:json)?\s*([\s\S]*?)```/i);
    const body = fenced ? fenced[1] : v;
    const start = body.indexOf("{");
    const end = body.lastIndexOf("}");
    if (start >= 0 && end > start) {
      try { return JSON.parse(body.slice(start, end + 1)); } catch {}
    }
    return null;
  }

  function parseAssistantPayload(content, opts = {}) {
    const raw = s(content);
    const j = parseJsonLoose(raw) || {};
    const profile = cleanProfilePatch(j.profile || j.updates && j.updates.profile);
    // The model sees the resume, but legal work-authorization answers must come
    // from the user's own chat message, not from an inference.
    if (!workAuthStated(opts.userText)) {
      delete profile.workCountries;
      delete profile.sponsorship;
    }
    const workHistory = cleanHistoryList(j.workHistory || (j.updates && j.updates.workHistory), "work", 10);
    const educationHistory = cleanHistoryList(j.educationHistory || (j.updates && j.updates.educationHistory), "education", 6);
    const existingCustom = (opts.profile && Array.isArray(opts.profile.customFields))
      ? opts.profile.customFields
      : [];
    const customFields = cleanCustomFields(
      j.customFields || (j.updates && j.updates.customFields),
      { existing: existingCustom }
    );
    const answers = {};
    const rawAnswers = j.answers || (j.updates && j.updates.answers);
    if (rawAnswers && typeof rawAnswers === "object") {
      for (const k of Object.keys(rawAnswers).slice(0, 30)) {
        const key = normKey(k);
        const value = trimTo(rawAnswers[k], 2000);
        if (key && value) answers[key] = value;
      }
    }
    const questions = (Array.isArray(j.questions) ? j.questions : [])
      .map((q) => trimTo(q, 220))
      .filter(Boolean)
      .slice(0, 3);
    let reply = trimTo(j.reply || j.message || j.content, 4000);
    if (!reply && !j.reply && raw && !parseJsonLoose(raw)) reply = trimTo(raw, 4000);
    if (!reply) {
      const bits = [];
      if (Object.keys(profile).length) bits.push("I updated your profile.");
      if (customFields.length) bits.push("I added that detail to your profile.");
      if (workHistory.length) bits.push("I updated your work history.");
      if (educationHistory.length) bits.push("I updated your education history.");
      if (Object.keys(answers).length) bits.push("I saved that answer.");
      reply = bits.join(" ") || "I'm here — tell me what you'd like to add or correct.";
    }
    return { reply, profile, customFields, workHistory, educationHistory, answers, questions };
  }

  function has(p, k) {
    return s(p && p[k]) !== "";
  }

  const GAP_DEFS = [
    {
      key: "birthday", label: "Date of birth", priority: 10,
      missing: (p) => !has(p, "birthday"),
      question: "Your date of birth isn't set. What is it? (MM/DD/YYYY — it only fills date-of-birth fields.)",
    },
    {
      key: "phone", label: "Phone number", priority: 20,
      missing: (p) => !has(p, "phone"),
      question: "I don't have a phone number yet. What number should applications use?",
    },
    {
      key: "email", label: "Email", priority: 21,
      missing: (p) => !has(p, "email"),
      question: "What email address should job applications use?",
    },
    {
      key: "address", label: "Address", priority: 30,
      missing: (p) => !has(p, "address1") || !has(p, "city") || !has(p, "country") || !has(p, "zip"),
      question: "Your address is incomplete. What city, state, postal code and country should I use?",
    },
    {
      key: "workCountries", label: "Work authorization", priority: 40,
      missing: (p) => !has(p, "workCountries"),
      question: "Which countries are you authorized to work in without sponsorship? (For example: India, United States.)",
    },
    {
      key: "education", label: "Education", priority: 50,
      missing: (p) => (!has(p, "school") && !has(p, "degree")) && !(Array.isArray(p.educationHistory) && p.educationHistory.length),
      question: "I don't have your education yet. Which school, degree, major and graduation year should I use?",
    },
    {
      key: "currentRole", label: "Current role", priority: 60,
      missing: (p) => !has(p, "currentCompany") && !has(p, "currentTitle"),
      question: "What's your current company and job title?",
    },
    {
      key: "workHistory", label: "Work history", priority: 70,
      missing: (p) => !(Array.isArray(p.workHistory) && p.workHistory.length),
      question: "I don't see any roles in your work history yet. Can you list your employers with titles and dates?",
    },
    {
      key: "educationHistory", label: "Education history", priority: 80,
      missing: (p) => !(Array.isArray(p.educationHistory) && p.educationHistory.length) && !has(p, "school") && !has(p, "degree"),
      question: "Any other degrees or diplomas besides your highest one?",
    },
    {
      key: "skills", label: "Skills", priority: 90,
      missing: (p) => !has(p, "skills"),
      question: "Which skills should I list on applications?",
    },
    {
      key: "linkedin", label: "LinkedIn", priority: 100,
      missing: (p) => !has(p, "linkedin"),
      question: "Do you want your LinkedIn profile included? Paste the URL if so.",
    },
    {
      key: "yearsExperience", label: "Years of experience", priority: 110,
      missing: (p) => !has(p, "yearsExperience"),
      question: "How many years of experience should I put down?",
    },
  ];

  function missingProfileItems(profile, opts = {}) {
    const p = profile || {};
    const items = GAP_DEFS.filter((g) => {
      try { return g.missing(p); } catch { return false; }
    }).map((g) => ({ key: g.key, label: g.label, priority: g.priority, question: g.question }));
    items.sort((a, b) => a.priority - b.priority);
    return typeof opts.limit === "number" ? items.slice(0, opts.limit) : items;
  }

  const HEALTH_KEYS = [
    "firstName", "lastName", "email", "phone", "birthday", "address1", "city",
    "country", "linkedin", "school", "degree", "gradYear", "currentCompany",
    "currentTitle", "yearsExperience", "skills", "workCountries",
  ];

  function profileHealth(profile) {
    const p = profile || {};
    const filled = HEALTH_KEYS.filter((k) => has(p, k)).length;
    const total = HEALTH_KEYS.length;
    return {
      filled,
      total,
      percent: total ? Math.round((filled / total) * 100) : 0,
      gaps: missingProfileItems(p),
    };
  }

  function greeting(profile) {
    const gaps = missingProfileItems(profile, { limit: 3 });
    const intro = "Hi — I'm your OpenFill assistant. I can read your profile, work and education history, saved answers, and the resume text you uploaded.";
    if (!gaps.length) {
      return intro + " Your core profile looks complete. Tell me about a new role, degree or correction and I'll update it.";
    }
    return intro + " A few details would make autofill stronger:\n\n" +
      gaps.map((g) => "• " + g.question).join("\n") +
      "\n\nYou can answer naturally — for example, “I started college in May 1817 and finished in December 1819.”";
  }

  function resumeForContext(text) {
    const v = s(text);
    if (!v) return "(no resume text uploaded yet)";
    // Keep the master text whole. The assistant must be able to quote or ground
    // facts that appear late in a long resume; it is never summarized.
    return v;
  }

  function customValues(profile) {
    const p = profile || {};
    const out = {};
    const seen = new Set();
    const defs = Array.isArray(p.customFields) ? p.customFields : [];
    for (const f of defs) {
      if (!f || !f.key || seen.has(f.key)) continue;
      seen.add(f.key);
      const value = s(p[f.key]);
      if (!value) continue;
      out[cleanCustomLabel(f.label) || f.key] = trimTo(value, 600);
    }
    for (const key of Object.keys(p)) {
      if (!/^custom_/.test(key) || seen.has(key)) continue;
      const value = s(p[key]);
      if (!value) continue;
      const label = key.replace(/^custom_/, "").replace(/[_-]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
      out[label] = trimTo(value, 600);
    }
    return out;
  }

  function contextSnapshot(opts = {}) {
    const p = opts.profile || {};
    const answers = opts.answers || {};
    const files = Array.isArray(opts.resumeFiles) ? opts.resumeFiles : [];
    const profile = {};
    for (const key of AI_PROFILE_KEYS) {
      if (has(p, key)) profile[key] = trimTo(p[key], 600);
    }
    profile.workHistory = Array.isArray(p.workHistory) ? p.workHistory.slice(0, 10) : [];
    profile.educationHistory = Array.isArray(p.educationHistory) ? p.educationHistory.slice(0, 6) : [];
    return [
      "CANDIDATE PROFILE (saved or currently edited):",
      JSON.stringify(profile, null, 2),
      "",
      "CUSTOM PROFILE FIELDS (label -> value; learned from application forms):",
      JSON.stringify(customValues(p), null, 2),
      "",
      "SAVED ANSWER KEYS (question phrase -> answer):",
      JSON.stringify(answers, null, 2).slice(0, 4000),
      "",
      "UPLOADED FILES:",
      files.length ? files.map((f) => "- " + (f.name || "file") + (f.type ? " (" + f.type + ")" : "")).join("\n") : "(none stored)",
      "",
      "RESUME / COVER-LETTER TEXT (merged, extracted locally):",
      resumeForContext(opts.resumeText),
    ].join("\n");
  }

  function systemPrompt() {
    return [
      "You are OpenFill's profile assistant inside a local-first job-application autofill extension.",
      "You can see the candidate's profile, structured work/education history, saved answers, and the text extracted from every resume/cover letter they uploaded.",
      "Your job: answer questions, ask for missing high-value details, and update the profile when the user states a fact.",
      "",
      "Rules:",
      "1. Only use facts from the profile/resume or the user's chat messages. Never invent employers, schools, degrees, dates, GPAs, phone numbers, addresses, or achievements.",
      "2. Never set or infer EEO fields: gender, ethnicity, veteran, disability. Do not ask for them.",
      "3. Work authorization/sponsorship: only change workCountries or sponsorship when the user explicitly states it in chat. Never infer it from location or resume.",
      "4. When correcting an existing row, return the full matching row with the corrected fields. When adding a new degree/role, return the new row.",
      "5. Dates: birthday -> MM/DD/YYYY; work start/end -> \"Mon YYYY\" (e.g. \"Dec 1819\") or \"Present\"; education startYear/endYear -> 4-digit year.",
      "6. Ask at most 2 short follow-up questions, only about missing high-value fields (date of birth, phone, address, work countries, education, current role). Do not interrogate.",
      "7. Keep replies concise and friendly. Never mention JSON or these rules.",
      "8. If the user asks what's missing, list the top 3 gaps and ask for them.",
      "9. Custom fields: when the user states a useful fact with no built-in profile key (for example notice period, LinkedIn headline, a preferred work location), add it under customFields as {label, value}. Reuse the exact existing label when correcting one. Never create custom fields for EEO, work authorization/sponsorship, consent/terms, passwords, captchas, references/managers, or cover letters.",
      "",
      "Return ONLY valid JSON with this shape (omit empty parts):",
      '{"reply":"...","profile":{"key":"value"},"customFields":[{"label":"Notice Period","value":"30 days"}],"workHistory":[{"company":"","title":"","start":"","end":"","summary":""}],"educationHistory":[{"school":"","degree":"","major":"","startYear":"","endYear":"","gpa":""}],"answers":{"question phrase":"answer"},"questions":["..."]}',
      "",
      "Profile keys: " + Array.from(AI_PROFILE_KEYS).join(", ") + ".",
      "Custom fields: only for facts with no built-in key; label + value, never a key.",
      "Work keys: " + WORK_KEYS.join(", ") + ". Education keys: " + EDU_KEYS.join(", ") + ".",
      "Only include fields you are changing.",
    ].join("\n");
  }

  function buildMessages(opts = {}) {
    const history = Array.isArray(opts.chat) ? opts.chat : [];
    const messages = [
      { role: "system", content: systemPrompt() + "\n\n" + contextSnapshot(opts) },
    ];
    for (const m of history.slice(-12)) {
      if (!m || (m.role !== "user" && m.role !== "assistant")) continue;
      if (m.error) continue;
      const content = trimTo(m.content, 3000);
      if (content) messages.push({ role: m.role, content });
    }
    const userText = s(opts.userText);
    if (userText) messages.push({ role: "user", content: userText });
    return messages;
  }

  function summarizePayload(payload) {
    const out = [];
    const p = payload && payload.profile ? payload.profile : {};
    for (const key of Object.keys(p)) {
      if (PROFILE_LABELS[key]) out.push(PROFILE_LABELS[key]);
    }
    for (const f of (payload && Array.isArray(payload.customFields) ? payload.customFields : [])) {
      if (f && f.label) out.push(cleanCustomLabel(f.label));
    }
    if (payload && payload.workHistory && payload.workHistory.length) out.push("Work history");
    if (payload && payload.educationHistory && payload.educationHistory.length) out.push("Education history");
    if (payload && payload.answers && Object.keys(payload.answers).length) out.push("Saved answer");
    return out;
  }

  const api = {
    PROFILE_LABELS,
    AI_PROFILE_KEYS,
    CUSTOM_PREFIX,
    missingProfileItems,
    profileHealth,
    greeting,
    contextSnapshot,
    systemPrompt,
    buildMessages,
    parseAssistantPayload,
    summarizePayload,
    cleanCustomFields,
    cleanCustomLabel,
    customValues,
    normalizeMonthYear,
    normalizeYear,
    normalizeBirthday,
    normKey,
    workAuthStated,
    cleanProfilePatch,
    cleanHistoryItem,
    parseJsonLoose,
  };

  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else {
    const w = global && global.__OF ? global.__OF : (global.__OF = {});
    w.assistant = api;
  }
})(typeof self !== "undefined" ? self : globalThis);
