/* OpenFill — defaults, profile schema, label alias vocabulary.
 * Everything here is OUR canonical vocabulary (category-level parity with what
 * job applications ask, written from scratch; no vendor strings). */
(function () {
  "use strict";
  if (window.__OF && window.__OF.config) return;

  const CONFIG = {
    // Provider defaults. Mercury 3 (Inception Labs) is the recommended default:
    // it answers a full mapping prompt in ~2s and only has one chat model.
    // The Cline gateway stays selectable; its model list is separate, so ids
    // must never be sent across providers.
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

  const config = { CONFIG, PROFILE_FIELDS, CATEGORIES, LABEL_ALIASES, DEFAULT_ANSWERS };
  const w = window.__OF || (window.__OF = {});
  w.config = config;
})();
