/* OpenFill — defaults, profile schema, label alias vocabulary.
 * Everything here is OUR canonical vocabulary (category-level parity with what
 * job applications ask, written from scratch; no vendor strings). */
(function () {
  "use strict";
  if (window.__OF && window.__OF.config) return;

  const CONFIG = {
    // Provider defaults. `src/providers.js` is the live registry the options
    // page and the service worker read; this block is a legacy snapshot kept
    // for older callers. Mercury 3 (Inception Labs) stays the default.
    defaultProvider: "mercury",
    defaultBaseUrl: "https://api.inceptionlabs.ai/v1",
    defaultModel: "mercury-3",
    providerModels: {
      mercury: ["mercury-3"],
      cline: [
        "nvidia/nemotron-3.5-super-vl:free",
        "cohere/north-mini-code:free",
        "nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free",
        "nvidia/nemotron-3-ultra-550b-a55b:free",
      ],
      groq: [
        "openai/gpt-oss-120b",
        "openai/gpt-oss-20b",
        "qwen/qwen3.8-27b",
      ],
    },
    freeFallbackModels: [
      "cohere/north-mini-code:free",
      "nvidia/nemotron-3.5-super-vl:free",
    ],
    knownFreeModels: [
      "nvidia/nemotron-3.5-super-vl:free",
      "cohere/north-mini-code:free",
      "nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free",
      "nvidia/nemotron-3-ultra-550b-a55b:free",
    ],
    requestTimeoutMs: 45000,
    maxTokens: 900, // reasoning models need room; empty content at tiny budgets (see docs/MODELS.md)
    temperatureMapping: 0.0,
    temperatureAnswers: 0.7,

    // Feature defaults
    aiAnswersEnabled: true,
    fillCategories: true, // EEO / work-auth by default off? -> controlled per-category in options
    humanType: true,

    // Panel
    panelMinWidth: 340,
  };

  // ---- profile schema ---------------------------------------------------------
  // key -> { label, category, type }
  const PROFILE_FIELDS = [
    // Personal
    { key: "firstName", label: "First Name", cat: "personal", type: "text" },
    { key: "lastName", label: "Last Name", cat: "personal", type: "text" },
    { key: "fullName", label: "Full Name", cat: "personal", type: "text" },
    { key: "preferredName", label: "Preferred Name", cat: "personal", type: "text" },
    { key: "email", label: "Email", cat: "personal", type: "email" },
    { key: "phone", label: "Phone", cat: "personal", type: "tel" },
    { key: "phoneCode", label: "Phone Country Code", cat: "personal", type: "text" },
    { key: "birthday", label: "Birthday", cat: "personal", type: "date" },
    // Location
    { key: "address1", label: "Address", cat: "location", type: "text" },
    { key: "address2", label: "Address 2", cat: "location", type: "text" },
    { key: "city", label: "City", cat: "location", type: "text" },
    { key: "state", label: "State / Province", cat: "location", type: "text" },
    { key: "zip", label: "Postal Code", cat: "location", type: "text" },
    { key: "country", label: "Country", cat: "location", type: "text" },
    // Links + social
    { key: "linkedin", label: "LinkedIn", cat: "links", type: "url" },
    { key: "github", label: "GitHub", cat: "links", type: "url" },
    { key: "portfolio", label: "Portfolio", cat: "links", type: "url" },
    { key: "website", label: "Website", cat: "links", type: "url" },
    // Education
    { key: "school", label: "School", cat: "education", type: "text" },
    { key: "degree", label: "Highest Degree", cat: "education", type: "text" },
    { key: "major", label: "Major", cat: "education", type: "text" },
    { key: "gradYear", label: "Graduation Year", cat: "education", type: "text" },
    { key: "gradMonth", label: "Graduation Month", cat: "education", type: "text" },
    { key: "gpa", label: "GPA", cat: "education", type: "text" },
    // Experience
    { key: "currentCompany", label: "Current Company", cat: "experience", type: "text" },
    { key: "currentTitle", label: "Current Role", cat: "experience", type: "text" },
    { key: "startDate", label: "Start Date", cat: "experience", type: "text" },
    { key: "endDate", label: "End Date", cat: "experience", type: "text" },
    { key: "yearsExperience", label: "Years of Experience", cat: "experience", type: "text" },
    { key: "skills", label: "Skills", cat: "experience", type: "text" },
    { key: "expectedCtc", label: "Expected CTC", cat: "experience", type: "text" },
    { key: "currentCtc", label: "Current CTC", cat: "experience", type: "text" },
    { key: "resumeText", label: "Resume Text", cat: "experience", type: "textarea", internal: true },
    // Work authorization
    { key: "workCountries", label: "Countries Authorized to Work In", cat: "workauth", type: "text" },    { key: "workAuth", label: "Work Authorization (derived per-country)", cat: "workauth", type: "bool" },
    { key: "sponsorship", label: "Needs Sponsorship", cat: "workauth", type: "bool" },
    // EEO (empty by default; user opts in)
    { key: "gender", label: "Gender", cat: "eeo", type: "text" },
    { key: "ethnicity", label: "Ethnicity", cat: "eeo", type: "text" },
    { key: "veteran", label: "Veteran Status", cat: "eeo", type: "bool" },
    { key: "disability", label: "Disability Status", cat: "eeo", type: "bool" },
  ];

  const CATEGORIES = [
    { id: "personal", label: "Personal", defaultOn: true },
    { id: "location", label: "Location", defaultOn: true },
    { id: "links", label: "Social & Links", defaultOn: true },
    { id: "education", label: "Education", defaultOn: true },
    { id: "experience", label: "Experience", defaultOn: true },
    { id: "workauth", label: "Work Authorization", defaultOn: true },
    { id: "eeo", label: "Demographic (EEO)", defaultOn: false },
    { id: "custom", label: "Additional fields", defaultOn: true },
  ];

  // Label aliases -> canonical key. Ours; roughly matches category vocabulary.
  const LABEL_ALIASES = {
    "first name": "firstName",
    firstname: "firstName",
    "given name": "firstName",
    fname: "firstName",
    "last name": "lastName",
    lastname: "lastName",
    "surname": "lastName",
    "family name": "lastName",
    "legal first name": "firstName",
    "legal last name": "lastName",
    "full name": "fullName",
    "full legal name": "fullName",
    "legal name": "fullName",
    "candidate name": "fullName",
    "applicant name": "fullName",
    "your name": "fullName",
    "preferred name": "preferredName",
    "preferred first name": "preferredName",
    "nickname": "preferredName",
    "email address": "email",
    email: "email",
    "confirm email": "email",
    "re enter email": "email",
    "phone number": "phone",
    "mobile phone": "phone",
    "primary phone": "phone",
    phone: "phone",
    telephone: "phone",
    "mobile number": "phone",
    "country code": "phoneCode",
    "phone country code": "phoneCode",
    "dial code": "phoneCode",
    "phone country": "phoneCode",
    dob: "birthday",
    birthday: "birthday",
    "date of birth": "birthday",
    "birth date": "birthday",
    address: "address1",
    "street address": "address1",
    "address line 1": "address1",
    "address line 2": "address2",
    "address 2": "address2",
    "street address line 2": "address2",
    city: "city",
    town: "city",
    "current city": "city",
    "base city": "city",
    "base location": "city",
    "current location": "city",
    "you are based in": "city",
    "based out of": "city",
    state: "state",
    "state / province": "state",
    province: "state",
    county: "state",
    region: "state",
    "zip code": "zip",
    "zip postal code": "zip",
    "postal code": "zip",
    postcode: "zip",
    country: "country",
    "country / region": "country",
    "nationality": "country",
    linkedin: "linkedin",
    "linkedin profile": "linkedin",
    "linkedin url": "linkedin",
    "github profile": "github",
    "github url": "github",
    github: "github",
    "portfolio url": "portfolio",
    portfolio: "portfolio",
    "personal website": "website",
    website: "website",
    "school": "school",
    college: "school",
    university: "school",
    "most recent school": "school",
    "highest degree": "degree",
    "degree": "degree",
    "education level": "degree",
    major: "major",
    "field of study": "major",
    "graduation year": "gradYear",
    "graduation date": "gradYear",
    "expected graduation": "gradYear",
    "graduation month": "gradMonth",
    gpa: "gpa",
    "current company": "currentCompany",
    "current employer": "currentCompany",
    company: "currentCompany",
    "current role": "currentTitle",
    "current title": "currentTitle",
    "job title": "currentTitle",
    "years of experience": "yearsExperience",
    "years experience": "yearsExperience",
    "work experience": "yearsExperience",
    skills: "skills",
    "expected ctc": "expectedCtc",
    "expected compensation": "expectedCtc",
    "target compensation": "expectedCtc",
    "current ctc": "currentCtc",
    "current compensation": "currentCtc",
    "present compensation": "currentCtc",
    "authorized to work": "workAuth",
    "work authorization": "workAuth",
    "legally authorized to work in this country": "workAuth",
    "legally authorized to work": "workAuth",
    "permitted to work": "workAuth",
    "eligible to work": "workAuth",
    "right to work": "workAuth",
    sponsorship: "sponsorship",
    "require sponsorship": "sponsorship",
    "will you now or in the future require sponsorship to work": "sponsorship",
    "visa sponsorship": "sponsorship",
    gender: "gender",
    "sex": "gender",
    ethnicity: "ethnicity",
    race: "ethnicity",
    "race / ethnicity": "ethnicity",
    veteran: "veteran",
    "veteran status": "veteran",
    "protected veteran": "veteran",
    disability: "disability",
    "disability status": "disability",
    "do you have a disability": "disability",
    "hispanic or latino": "ethnicity",
    hispanic: "ethnicity",
    lgbt: "gender",
  };

  // ---- learned profile fields ------------------------------------------------
  // A website field OpenFill recognised but had no schema key for can become a
  // custom profile field after the user edits it and chooses to remember it.
  // Definitions live in profile.customFields; values live under the flat key
  // (for example profile.custom_notice_period = "30 days"). Keys are stable
  // and namespaced so they can never collide with the built-in schema.
  const CUSTOM_PREFIX = "custom_";

  function normLabel(s) {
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

  function cleanCustomLabel(label) {
    return String(label == null ? "" : label)
      .replace(/\s*\((?:not in profile|optional|required|if any|if applicable|if different)\)\s*$/i, "")
      .replace(/\s*\*\s*$/, "")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 80);
  }

  function keyToLabel(key) {
    return String(key || "")
      .replace(/^custom_/, "")
      .replace(/[_-]+/g, " ")
      .replace(/\b\w/g, (c) => c.toUpperCase())
      .trim();
  }

  // Normalized definitions, including orphan custom_* values from an imported
  // profile that has no metadata yet. Duplicate labels keep the first key.
  function customFieldsFor(profile) {
    const p = profile && typeof profile === "object" ? profile : {};
    const out = [];
    const builtIn = new Set(PROFILE_FIELDS.map((f) => f.key));
    const seenKeys = new Set();
    const seenLabels = new Set();
    const add = (key, label, cat, type) => {
      key = String(key || "");
      if (!key.startsWith(CUSTOM_PREFIX) || builtIn.has(key) || seenKeys.has(key)) return;
      const clean = cleanCustomLabel(label) || keyToLabel(key);
      const n = normLabel(clean);
      if (!n || seenLabels.has(n)) return;
      seenKeys.add(key);
      seenLabels.add(n);
      out.push({
        key,
        label: clean,
        cat: cat || "custom",
        type: type || "text",
        custom: true,
      });
    };
    for (const f of Array.isArray(p.customFields) ? p.customFields : []) {
      if (f && typeof f === "object") add(f.key, f.label || keyToLabel(f.key), f.cat, f.type);
    }
    for (const key of Object.keys(p)) {
      if (key.startsWith(CUSTOM_PREFIX)) add(key, keyToLabel(key), "custom", "text");
    }
    return out;
  }

  function profileFieldsFor(profile) {
    return PROFILE_FIELDS.concat(customFieldsFor(profile));
  }

  function customFieldKey(label, profile) {
    const clean = cleanCustomLabel(label);
    const n = normLabel(clean);
    if (!n) return "";
    const existing = customFieldsFor(profile);
    for (const f of existing) {
      if (normLabel(f.label) === n) return f.key;
    }
    const taken = new Set(PROFILE_FIELDS.map((f) => f.key));
    for (const f of existing) taken.add(f.key);
    if (profile && typeof profile === "object") {
      for (const key of Object.keys(profile)) {
        if (key.startsWith(CUSTOM_PREFIX)) taken.add(key);
      }
    }
    const slug = n.replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 48);
    if (!slug) return "";
    let key = CUSTOM_PREFIX + slug;
    let i = 2;
    while (taken.has(key)) key = CUSTOM_PREFIX + slug + "_" + i++;
    return key;
  }

  function customAliasesFor(profile) {
    const out = {};
    for (const f of customFieldsFor(profile)) {
      const n = normLabel(f.label);
      if (!n || LABEL_ALIASES[n]) continue;
      out[n] = f.key;
    }
    return out;
  }

  // Answer presets for common yes/no application questions (user editable)
  const DEFAULT_ANSWERS = {
    "over the age of 18": "",
    "over 18": "",
    "over the age of 21": "",
    "industry experience": "",
    "why do you want to work here": "",
    "why are you a good fit": "",
    "what do you know about our company": "",
  };

  const config = {
    CONFIG,
    PROFILE_FIELDS,
    CATEGORIES,
    LABEL_ALIASES,
    DEFAULT_ANSWERS,
    CUSTOM_PREFIX,
    normLabel,
    cleanCustomLabel,
    keyToLabel,
    customFieldKey,
    customFieldsFor,
    profileFieldsFor,
    customAliasesFor,
  };
  const w = window.__OF || (window.__OF = {});
  w.config = config;
})();
