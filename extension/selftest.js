/* OpenFill — in-extension self-test.
 *
 * Runs the real parser, matcher, filler, history planner, site-memory helpers,
 * and tracker against fixtures built in this page. It never reads or writes the
 * user's profile, saved answers, API key, or application history, and it makes
 * no network requests. Open it from Settings → Run the built-in self-test.
 */
(function () {
  "use strict";

  const OF = window.__OF;
  const $ = (id) => document.getElementById(id);
  const fixtureEl = $("fixture");
  const fixtureNameEl = $("fixtureName");
  const resultsEl = $("results");
  const summaryEl = $("summary");
  const summaryCopyEl = $("summaryCopy");
  const statPassEl = $("statPass");
  const statFailEl = $("statFail");
  const statTotalEl = $("statTotal");
  const statMsEl = $("statMs");
  const groupCountEl = $("groupCount");
  const runBtn = $("runBtn");
  const copyBtn = $("copyBtn");

  const results = [];
  let currentGroup = "Setup";
  let running = false;
  let lastMs = 0;

  // ---- tiny test harness ----------------------------------------------------
  function group(name) {
    currentGroup = name;
  }

  function record(name, ok, detail) {
    results.push({
      group: currentGroup,
      name,
      ok,
      detail: detail == null ? "" : String(detail),
    });
  }

  async function test(name, fn) {
    try {
      const detail = await fn();
      record(name, true, detail);
    } catch (e) {
      record(name, false, e && e.message ? e.message : String(e));
    }
  }

  function assert(cond, msg) {
    if (!cond) throw new Error(msg || "assertion failed");
  }

  function eq(actual, expected, msg) {
    const a = JSON.stringify(actual);
    const e = JSON.stringify(expected);
    if (a !== e) {
      throw new Error((msg ? msg + ": " : "") + "expected " + e + ", got " + a);
    }
  }

  function includes(haystack, needle, msg) {
    if (String(haystack).indexOf(needle) === -1) {
      throw new Error((msg ? msg + ": " : "") + "missing " + JSON.stringify(needle));
    }
  }

  // ---- fixture helpers ------------------------------------------------------
  function mount(html, label) {
    fixtureEl.innerHTML = html;
    fixtureNameEl.textContent = label || "";
    // Force layout so parser visibility checks and scrollIntoView have a box.
    void fixtureEl.offsetHeight;
  }

  function unmount() {
    fixtureEl.innerHTML = "";
    fixtureNameEl.textContent = "";
  }

  function parseNow() {
    return OF.parser.parseForm(fixtureEl);
  }

  function mapByName(fields) {
    const map = new Map();
    for (const f of fields) if (f.name) map.set(f.name, f);
    return map;
  }

  function el(name) {
    return fixtureEl.querySelector('[name="' + name + '"]');
  }

  function val(name) {
    const node = el(name);
    return node ? node.value : null;
  }

  function text(name) {
    const node = el(name);
    if (!node) return null;
    if (node.tagName === "SELECT") {
      return node.options[node.selectedIndex] ? node.options[node.selectedIndex].textContent.trim() : "";
    }
    return node.value;
  }

  function checked(name) {
    const node = el(name);
    return !!(node && node.checked);
  }

  function field(map, name) {
    const f = map.get(name);
    assert(f, "field not parsed: " + name);
    return f;
  }

  // ---- fixtures -------------------------------------------------------------
  const STANDARD = `
    <form autocomplete="off">
      <div class="row2">
        <div><label for="st-first">First Name *</label><input id="st-first" name="st_first" required></div>
        <div><label for="st-last">Last Name</label><input id="st-last" name="st_last"></div>
      </div>
      <div><label for="st-full">Full Legal Name</label><input id="st-full" name="st_full"></div>
      <div class="row2">
        <div><label for="st-email">Email</label><input id="st-email" name="st_email" type="email"></div>
        <div><label for="st-phone">Phone</label><input id="st-phone" name="st_phone" type="tel" placeholder="+1 555 010 0100"></div>
      </div>
      <div class="row2">
        <div><label for="st-birth">Date of Birth</label><input id="st-birth" name="st_birth" type="date"></div>
        <div><label for="st-city">Current City</label><input id="st-city" name="st_city"></div>
      </div>
      <div class="row3">
        <div><label for="st-state">State</label><input id="st-state" name="st_state"></div>
        <div><label for="st-zip">Postal Code</label><input id="st-zip" name="st_zip"></div>
        <div>
          <label for="st-country">Country</label>
          <select id="st-country" name="st_country">
            <option value="">Select…</option>
            <option>India</option>
            <option>United States</option>
            <option>Canada</option>
            <option>United Kingdom</option>
          </select>
        </div>
      </div>
      <div class="row2">
        <div><label for="st-li">LinkedIn URL</label><input id="st-li" name="st_linkedin" type="url"></div>
        <div><label for="st-gh">GitHub</label><input id="st-gh" name="st_github" type="url"></div>
      </div>
      <div class="row2">
        <div><label for="st-port">Portfolio URL</label><input id="st-port" name="st_portfolio" type="url"></div>
        <div><label for="st-web">Website</label><input id="st-web" name="st_website" type="url"></div>
      </div>
      <div><label for="st-headline">LinkedIn headline</label><input id="st-headline" name="st_headline"></div>
      <div class="row2">
        <div><label for="st-school">School / University</label><input id="st-school" name="st_school"></div>
        <div>
          <label for="st-degree">Highest Degree</label>
          <select id="st-degree" name="st_degree">
            <option value="">Select…</option>
            <option>B.S.</option>
            <option>M.S.</option>
            <option>MBA</option>
          </select>
        </div>
      </div>
      <div class="row3">
        <div><label for="st-major">Major</label><input id="st-major" name="st_major"></div>
        <div><label for="st-grad">Graduation Year</label><input id="st-grad" name="st_grad"></div>
        <div><label for="st-gpa">GPA</label><input id="st-gpa" name="st_gpa"></div>
      </div>
      <div class="row2">
        <div><label for="st-company">Current Employer</label><input id="st-company" name="st_company"></div>
        <div><label for="st-title">Current Title</label><input id="st-title" name="st_title"></div>
      </div>
      <div><label for="st-years">Total Years of Experience</label><input id="st-years" name="st_years" type="number"></div>
      <div class="row2">
        <div>
          <label for="st-auth-us">Are you authorized to work in the United States?</label>
          <select id="st-auth-us" name="st_auth_us"><option value="">Select…</option><option value="yes">Yes</option><option value="no">No</option></select>
        </div>
        <div>
          <label for="st-auth-ca">Are you authorized to work in Canada?</label>
          <select id="st-auth-ca" name="st_auth_ca"><option value="">Select…</option><option value="yes">Yes</option><option value="no">No</option></select>
        </div>
      </div>
      <div class="row2">
        <div>
          <label for="st-auth-uk">Are you authorized to work in the United Kingdom?</label>
          <select id="st-auth-uk" name="st_auth_uk"><option value="">Select…</option><option value="yes">Yes</option><option value="no">No</option></select>
        </div>
        <div>
          <label for="st-sponsor-us">Will you require sponsorship to work in the United States?</label>
          <select id="st-sponsor-us" name="st_sponsor_us"><option value="">Select…</option><option value="yes">Yes</option><option value="no">No</option></select>
        </div>
      </div>
      <div>
        <label for="st-sponsor">Will you now or in the future require visa sponsorship?</label>
        <select id="st-sponsor" name="st_sponsor"><option value="">Select…</option><option value="yes">Yes</option><option value="no">No</option></select>
      </div>
      <div class="row3">
        <div>
          <label for="st-vet">Veteran Status</label>
          <select id="st-vet" name="st_vet"><option value="">Select…</option><option value="yes">Yes</option><option value="no">No</option><option value="pnts">Prefer not to say</option></select>
        </div>
        <div>
          <label for="st-dis">Disability Status</label>
          <select id="st-dis" name="st_dis"><option value="">Select…</option><option value="yes">Yes</option><option value="no">No</option><option value="pnts">Prefer not to say</option></select>
        </div>
        <div>
          <label for="st-gender">Gender</label>
          <select id="st-gender" name="st_gender"><option value="">Select…</option><option>Male</option><option>Female</option><option>Non-binary</option><option>Prefer not to say</option></select>
        </div>
      </div>
      <div>
        <label for="st-age">Are you over the age of 18?</label>
        <select id="st-age" name="st_age"><option value="">Select…</option><option value="yes">Yes</option><option value="no">No</option></select>
      </div>
      <div><label for="st-why">Why do you want to work here?</label><textarea id="st-why" name="st_why" rows="2"></textarea></div>
      <div class="row2">
        <div><label for="st-ref">Reference Name</label><input id="st-ref" name="st_ref"></div>
        <div><label for="st-expected">Expected CTC</label><input id="st-expected" name="st_expected"></div>
      </div>
      <div><label for="st-current-ctc">Current CTC</label><input id="st-current-ctc" name="st_current_ctc"></div>
      <div class="row2">
        <div>
          <label for="st-start-month">Start Date</label>
          <select id="st-start-month" name="st_start_month">
            <option value="">Month</option><option>January</option><option>February</option><option>March</option><option>April</option>
            <option>May</option><option>June</option><option>July</option><option>August</option><option>September</option>
            <option>October</option><option>November</option><option>December</option>
          </select>
        </div>
        <div>
          <label for="st-start-year">Start Date</label>
          <select id="st-start-year" name="st_start_year">
            <option value="">Year</option><option>2018</option><option>2019</option><option>2020</option><option>2021</option>
            <option>2022</option><option>2023</option><option>2024</option><option>2025</option><option>2026</option>
          </select>
        </div>
      </div>
      <fieldset>
        <legend>Work preference</legend>
        <label class="inline"><input type="radio" id="st-remote-yes" name="st_remote" value="yes" aria-label="Remote"> Remote</label>
        <label class="inline"><input type="radio" id="st-remote-no" name="st_remote" value="no" aria-label="On-site"> On-site</label>
      </fieldset>
      <label class="inline"><input type="checkbox" id="st-consent" name="st_consent"> I agree to the terms</label>
      <div class="edge">
        <label for="st-disabled">Disabled field</label><input id="st-disabled" name="st_disabled" disabled value="keep">
        <label for="st-readonly">Read-only field</label><input id="st-readonly" name="st_readonly" readonly value="keep">
        <input type="hidden" name="st_hidden" value="keep">
        <label for="st-honeypot">Leave this field empty</label><input id="st-honeypot" name="honeypot" value="keep">
        <div id="st-editable" contenteditable="true">keep</div>
        <label for="st-mystery">Favorite color</label><input id="st-mystery" name="st_mystery">
      </div>
    </form>`;

  const HARD = `
    <form autocomplete="off">
      <label>First Name <input id="hd-first" name="hd_first"></label>
      <span id="hd-email-label">Email address</span>
      <input id="hd-email" name="hd_email" aria-labelledby="hd-email-label">
      <table>
        <tr><td>Highest School</td><td><input id="hd-school" name="hd_school"></td></tr>
        <tr><td>Highest Degree</td><td><input id="hd-degree" name="hd_degree"></td></tr>
      </table>
      <div class="note">Portfolio URL</div>
      <input id="hd-portfolio" name="hd_portfolio">

      <h3>Current Employer</h3>
      <div class="row2">
        <div><label for="hd-cur-company">Company Name</label><input id="hd-cur-company" name="hd_cur_company"></div>
        <div><label for="hd-cur-title">Job Title</label><input id="hd-cur-title" name="hd_cur_title"></div>
      </div>
      <div><label for="hd-cur-start">Start Date</label><input id="hd-cur-start" name="hd_cur_start" type="month"></div>

      <h3>Previous Employer 1</h3>
      <div class="row2">
        <div><label for="hd-p1-company">Company Name</label><input id="hd-p1-company" name="hd_p1_company"></div>
        <div><label for="hd-p1-title">Job Title</label><input id="hd-p1-title" name="hd_p1_title"></div>
      </div>
      <div class="row2">
        <div><label for="hd-p1-start">Start Date</label><input id="hd-p1-start" name="hd_p1_start" type="month"></div>
        <div><label for="hd-p1-end">End Date</label><input id="hd-p1-end" name="hd_p1_end" type="month"></div>
      </div>
      <div><label for="hd-p1-summary">What did you do there? (roles &amp; responsibilities)</label><textarea id="hd-p1-summary" name="hd_p1_summary" rows="2"></textarea></div>
      <div><label for="hd-p1-location">Location</label><input id="hd-p1-location" name="hd_p1_location"></div>

      <h3>Previous Employer 2</h3>
      <div class="row2">
        <div><label for="hd-p2-company">Company Name</label><input id="hd-p2-company" name="hd_p2_company"></div>
        <div><label for="hd-p2-title">Job Title</label><input id="hd-p2-title" name="hd_p2_title"></div>
      </div>
      <div class="row2">
        <div><label for="hd-p2-start">Start Date</label><input id="hd-p2-start" name="hd_p2_start" type="month"></div>
        <div><label for="hd-p2-end">End Date</label><input id="hd-p2-end" name="hd_p2_end" type="month"></div>
      </div>
      <div><label for="hd-p2-summary">What did you do there? (roles &amp; responsibilities)</label><textarea id="hd-p2-summary" name="hd_p2_summary" rows="2"></textarea></div>

      <h3>Education 1</h3>
      <div class="row2">
        <div><label for="hd-e1-school">School / University</label><input id="hd-e1-school" name="hd_e1_school"></div>
        <div><label for="hd-e1-degree">Degree</label><input id="hd-e1-degree" name="hd_e1_degree"></div>
      </div>
      <div class="row3">
        <div><label for="hd-e1-major">Major</label><input id="hd-e1-major" name="hd_e1_major"></div>
        <div><label for="hd-e1-end">Graduation Year</label><input id="hd-e1-end" name="hd_e1_end"></div>
        <div><label for="hd-e1-gpa">GPA</label><input id="hd-e1-gpa" name="hd_e1_gpa"></div>
      </div>

      <h3>Education 2</h3>
      <div class="row2">
        <div><label for="hd-e2-school">School / University</label><input id="hd-e2-school" name="hd_e2_school"></div>
        <div><label for="hd-e2-degree">Degree</label><input id="hd-e2-degree" name="hd_e2_degree"></div>
      </div>
      <div class="row3">
        <div><label for="hd-e2-major">Major</label><input id="hd-e2-major" name="hd_e2_major"></div>
        <div><label for="hd-e2-end">Graduation Year</label><input id="hd-e2-end" name="hd_e2_end"></div>
        <div><label for="hd-e2-gpa">GPA</label><input id="hd-e2-gpa" name="hd_e2_gpa"></div>
      </div>
    </form>`;

  const DUPLICATE = `
    <form autocomplete="off">
      <label for="dp-company-1">Company Name</label><input id="dp-company-1" name="dp_company_1">
      <label for="dp-company-2">Company Name</label><input id="dp-company-2" name="dp_company_2">
    </form>`;

  const MEMORY = `
    <form autocomplete="off">
      <label for="sm-first">First Name</label><input id="sm-first" name="sm_first">
      <label for="sm-country">Country</label>
      <select id="sm-country" name="sm_country">
        <option value="">Select…</option>
        <option value="us">United States</option>
        <option value="ca">Canada</option>
      </select>
    </form>`;

  const PROFILE = {
    fullName: "Riley Chen",
    firstName: "Riley",
    lastName: "Chen",
    preferredName: "Rye",
    email: "riley.chen@example.com",
    phone: "5551234567",
    phoneCode: "+1",
    birthday: "1990-05-14",
    address1: "42 Market Street",
    address2: "Apt 7",
    city: "San Francisco",
    state: "California",
    zip: "94105",
    country: "United States",
    linkedin: "https://www.linkedin.com/in/riley-chen",
    github: "https://github.com/riley-chen",
    portfolio: "https://riley.example.com/work",
    website: "https://riley.example.com",
    school: "State University",
    degree: "M.S.",
    major: "Computer Science",
    gradYear: "2016",
    gradMonth: "May",
    gpa: "3.9/4.0",
    currentCompany: "Acme Corp",
    currentTitle: "Senior Engineer",
    yearsExperience: "8",
    skills: "JavaScript, Python, SQL",
    workCountries: "United States, Canada",
    workAuth: "",
    sponsorship: "",
    workHistory: [
      {
        company: "Acme Corp",
        title: "Senior Engineer",
        start: "Jan 2021",
        end: "Present",
        summary: "Led platform reliability.",
      },
      {
        company: "Beta Labs",
        title: "Engineer",
        start: "Jun 2016",
        end: "Dec 2020",
        summary: "Built data pipelines.",
      },
      {
        company: "Gamma LLC",
        title: "Analyst",
        start: "Jul 2014",
        end: "May 2016",
        summary: "Analyzed supply data.",
      },
    ],
    educationHistory: [
      {
        school: "State University",
        degree: "M.S.",
        major: "Computer Science",
        startYear: "2014",
        endYear: "2016",
        gpa: "3.9/4.0",
      },
      {
        school: "City College",
        degree: "B.S.",
        major: "Mathematics",
        startYear: "2010",
        endYear: "2014",
        gpa: "",
      },
    ],
  };

  const ANSWERS = {
    "over the age of 18": "Yes",
    "why do you want to work here":
      "I want to build reliable tools that help people apply without losing their own voice.",
  };

  // ---- groups ---------------------------------------------------------------
  async function parserGroup() {
    group("Parser");
    mount(STANDARD, "Standard form");
    const fields = parseNow();
    const map = mapByName(fields);

    await test("discovers all 41 visible controls", () => eq(fields.length, 41));
    await test("reads explicit label text", () => eq(field(map, "st_first").label, "First Name"));
    await test("classifies input kinds", () => {
      eq(field(map, "st_email").kind, "email");
      eq(field(map, "st_phone").kind, "tel");
      eq(field(map, "st_birth").kind, "date");
      eq(field(map, "st_years").kind, "number");
      eq(field(map, "st_why").kind, "textarea");
      eq(field(map, "st_country").kind, "select");
      eq(field(map, "st_consent").kind, "checkbox");
    });
    await test("groups radios by name", () => {
      const radios = fields.filter((f) => f.name === "st_remote");
      eq(radios.length, 1);
      eq(radios[0].radioOptions.length, 2);
    });
    await test("detects paired month/year selects", () => {
      eq(field(map, "st_start_month").datePart, "month");
      eq(field(map, "st_start_year").datePart, "year");
    });
    await test("skips disabled controls", () => assert(!map.has("st_disabled")));
    await test("skips read-only controls", () => assert(!map.has("st_readonly")));
    await test("skips hidden controls", () => assert(!map.has("st_hidden")));
    await test("skips honeypot controls", () => assert(!map.has("honeypot")));
    await test("skips contenteditable regions", () => {
      const editable = fixtureEl.querySelector("#st-editable");
      assert(editable, "editable fixture missing");
      assert(!fields.some((f) => f.el === editable), "contenteditable was parsed");
    });
    await test("normalizes state names and abbreviations", () => {
      eq(OF.parser.stateFor("California"), "CA");
      eq(OF.parser.stateFor("CA"), "CA");
    });

    unmount();
  }

  async function hardParserGroup() {
    group("Parser — hard layout");
    mount(HARD, "Hard layout");
    const map = mapByName(parseNow());

    await test("reads a wrapping label", () => eq(field(map, "hd_first").label, "First Name"));
    await test("reads aria-labelledby", () => eq(field(map, "hd_email").label, "Email address"));
    await test("reads a table-cell label", () => {
      eq(field(map, "hd_school").label, "Highest School");
      eq(field(map, "hd_degree").label, "Highest Degree");
    });
    await test("reads preceding text", () => eq(field(map, "hd_portfolio").label, "Portfolio URL"));

    unmount();
  }

  async function matcherGroup() {
    group("Matcher");
    mount(STANDARD, "Standard form");
    const fields = OF.matcher.matchFields(parseNow(), PROFILE);
    const map = mapByName(fields);

    await test("maps identity fields", () => {
      eq(field(map, "st_first").profileKey, "firstName");
      eq(field(map, "st_last").profileKey, "lastName");
      eq(field(map, "st_full").profileKey, "fullName");
      eq(field(map, "st_email").profileKey, "email");
      eq(field(map, "st_phone").profileKey, "phone");
      eq(field(map, "st_birth").profileKey, "birthday");
    });
    await test("maps location fields", () => {
      eq(field(map, "st_city").profileKey, "city");
      eq(field(map, "st_state").profileKey, "state");
      eq(field(map, "st_zip").profileKey, "zip");
      eq(field(map, "st_country").profileKey, "country");
    });
    await test("maps link fields", () => {
      eq(field(map, "st_linkedin").profileKey, "linkedin");
      eq(field(map, "st_github").profileKey, "github");
      eq(field(map, "st_portfolio").profileKey, "portfolio");
      eq(field(map, "st_website").profileKey, "website");
    });
    await test("maps education fields", () => {
      eq(field(map, "st_school").profileKey, "school");
      eq(field(map, "st_degree").profileKey, "degree");
      eq(field(map, "st_major").profileKey, "major");
      eq(field(map, "st_grad").profileKey, "gradYear");
      eq(field(map, "st_gpa").profileKey, "gpa");
    });
    await test("maps current experience", () => {
      eq(field(map, "st_company").profileKey, "currentCompany");
      eq(field(map, "st_title").profileKey, "currentTitle");
      eq(field(map, "st_years").profileKey, "yearsExperience");
    });
    await test("maps work authorization and sponsorship", () => {
      eq(field(map, "st_auth_us").profileKey, "workAuth");
      eq(field(map, "st_auth_ca").profileKey, "workAuth");
      eq(field(map, "st_auth_uk").profileKey, "workAuth");
      eq(field(map, "st_sponsor_us").profileKey, "sponsorship");
      eq(field(map, "st_sponsor").profileKey, "sponsorship");
    });
    await test("maps voluntary self-ID fields", () => {
      eq(field(map, "st_vet").profileKey, "veteran");
      eq(field(map, "st_dis").profileKey, "disability");
      eq(field(map, "st_gender").profileKey, "gender");
    });
    await test("keeps profile text out of URL fields", () => {
      eq(field(map, "st_headline").profileKey, null);
      eq(field(map, "st_headline").manualHint, "profile-text");
    });
    await test("keeps reference fields person-specific", () => {
      eq(field(map, "st_ref").profileKey, null);
      eq(field(map, "st_ref").manualHint, "person-specific");
    });
    await test("leaves unknown questions unmapped", () => {
      eq(field(map, "st_why").profileKey, null);
      eq(field(map, "st_age").profileKey, null);
      eq(field(map, "st_mystery").profileKey, null);
    });
    await test("maps compensation fields", () => {
      eq(field(map, "st_expected").profileKey, "expectedCtc");
      eq(field(map, "st_current_ctc").profileKey, "currentCtc");
    });

    unmount();
  }

  async function fillerGroup() {
    group("Filler");
    mount(STANDARD, "Standard form");
    const fields = OF.matcher.matchFields(parseNow(), PROFILE);
    const byName = mapByName(fields);
    const report = await OF.filler.fillFields(fields, PROFILE, {
      humanType: false,
      answers: ANSWERS,
      profile: PROFILE,
    });
    const reportFor = (name) => {
      const f = byName.get(name);
      return f ? report.find((r) => r.index === f.index) : null;
    };

    await test("fills identity fields", () => {
      eq(val("st_first"), "Riley");
      eq(val("st_last"), "Chen");
      eq(val("st_full"), "Riley Chen");
    });
    await test("fills email and phone with country code", () => {
      eq(val("st_email"), PROFILE.email);
      eq(val("st_phone"), "+1 " + PROFILE.phone);
    });
    await test("normalizes date values and fills the state text field", () => {
      eq(val("st_birth"), "1990-05-14");
      eq(val("st_state"), "California");
    });
    await test("fills location fields", () => {
      eq(val("st_city"), "San Francisco");
      eq(val("st_zip"), "94105");
      eq(val("st_country"), "United States");
    });
    await test("fills link fields", () => {
      eq(val("st_linkedin"), PROFILE.linkedin);
      eq(val("st_github"), PROFILE.github);
      eq(val("st_portfolio"), PROFILE.portfolio);
      eq(val("st_website"), PROFILE.website);
    });
    await test("fills education fields", () => {
      eq(val("st_school"), "State University");
      eq(val("st_degree"), "M.S.");
      eq(val("st_major"), "Computer Science");
      eq(val("st_grad"), "2016");
      eq(val("st_gpa"), "3.9/4.0");
    });
    await test("fills current experience", () => {
      eq(val("st_company"), "Acme Corp");
      eq(val("st_title"), "Senior Engineer");
      eq(val("st_years"), "8");
    });
    await test("derives work authorization per country", () => {
      eq(text("st_auth_us"), "Yes");
      eq(text("st_auth_ca"), "Yes");
      eq(text("st_auth_uk"), "No");
    });
    await test("derives sponsorship per country", () => {
      eq(text("st_sponsor_us"), "No");
      eq(val("st_sponsor"), "");
    });
    await test("defaults veteran and disability to No", () => {
      eq(text("st_vet"), "No");
      eq(text("st_dis"), "No");
    });
    await test("leaves a blank gender select untouched", () => eq(val("st_gender"), ""));
    await test("fills saved answers", () => {
      eq(text("st_age"), "Yes");
      eq(val("st_why"), ANSWERS["why do you want to work here"]);
    });
    await test("never invents profile text or reference details", () => {
      eq(val("st_headline"), "");
      eq(val("st_ref"), "");
      eq(val("st_expected"), "");
      eq(val("st_current_ctc"), "");
      eq(val("st_mystery"), "");
    });
    await test("leaves edge-case controls untouched", () => {
      eq(val("st_disabled"), "keep");
      eq(val("st_readonly"), "keep");
      eq(val("st_hidden"), "keep");
      eq(val("honeypot"), "keep");
      eq(fixtureEl.querySelector("#st-editable").textContent.trim(), "keep");
      assert(!checked("st_consent"), "terms checkbox was checked");
      assert(!checked("st_remote"), "radio was selected");
    });
    await test("reports a substantial filled count", () => {
      const filled = report.filter((r) => r.status === "filled").length;
      assert(filled >= 20, "only " + filled + " fields filled");
    });
    await test("marks profile-text and person-specific fields manual", () => {
      eq(reportFor("st_headline").status, "manual");
      eq(reportFor("st_headline").reason, "profile-text");
      eq(reportFor("st_ref").status, "manual");
      eq(reportFor("st_ref").reason, "person-specific");
    });

    unmount();
  }

  async function duplicateGroup() {
    group("Filler — duplicate mapping");
    mount(DUPLICATE, "Duplicate labels");
    const fields = OF.matcher.matchFields(parseNow(), PROFILE);
    const byName = mapByName(fields);
    const report = await OF.filler.fillFields(fields, PROFILE, {
      humanType: false,
      profile: PROFILE,
    });

    await test("fills the first duplicate mapping", () => eq(val("dp_company_1"), "Acme Corp"));
    await test("leaves the second ambiguous duplicate blank", () => {
      eq(val("dp_company_2"), "");
      const f = byName.get("dp_company_2");
      const r = report.find((x) => x.index === f.index);
      eq(r.reason, "duplicate-mapping");
    });

    unmount();
  }

  async function categoryGroup() {
    group("Filler — category gating");
    mount(STANDARD, "Standard form");
    const fields = OF.matcher.matchFields(parseNow(), PROFILE);
    const byName = mapByName(fields);
    const report = await OF.filler.fillFields(fields, PROFILE, {
      humanType: false,
      categories: { links: false },
      answers: ANSWERS,
      profile: PROFILE,
    });

    await test("still fills personal fields when links are off", () => eq(val("st_first"), "Riley"));
    await test("skips link fields when the category is off", () => {
      eq(val("st_linkedin"), "");
      const f = byName.get("st_linkedin");
      const r = report.find((x) => x.index === f.index);
      eq(r.status, "skipped-category");
    });

    unmount();
  }

  async function historyGroup() {
    group("History");
    mount(HARD, "Repeated history blocks");
    const fields = OF.matcher.matchFields(parseNow(), PROFILE);
    const byName = mapByName(fields);
    const planned = OF.historyFill.plan(fields, PROFILE);
    const report = await OF.filler.fillFields(fields, PROFILE, {
      humanType: false,
      profile: PROFILE,
    });

    await test("plans repeated history blocks", () => {
      assert(planned >= 20, "planned only " + planned + " fields");
    });
    await test("fills the current role", () => {
      eq(val("hd_cur_company"), "Acme Corp");
      eq(val("hd_cur_title"), "Senior Engineer");
      eq(val("hd_cur_start"), "2021-01");
    });
    await test("fills previous employer 1 from history", () => {
      eq(val("hd_p1_company"), "Beta Labs");
      eq(val("hd_p1_title"), "Engineer");
      eq(val("hd_p1_start"), "2016-06");
      eq(val("hd_p1_end"), "2020-12");
      eq(val("hd_p1_summary"), "Built data pipelines.");
    });
    await test("leaves a previous-employer location blank", () => {
      eq(val("hd_p1_location"), "");
      const f = byName.get("hd_p1_location");
      const r = report.find((x) => x.index === f.index);
      eq(r.reason, "history-location");
    });
    await test("fills previous employer 2 from history", () => {
      eq(val("hd_p2_company"), "Gamma LLC");
      eq(val("hd_p2_title"), "Analyst");
      eq(val("hd_p2_start"), "2014-07");
      eq(val("hd_p2_end"), "2016-05");
      eq(val("hd_p2_summary"), "Analyzed supply data.");
    });
    await test("fills education 1", () => {
      eq(val("hd_e1_school"), "State University");
      eq(val("hd_e1_degree"), "M.S.");
      eq(val("hd_e1_major"), "Computer Science");
      eq(val("hd_e1_end"), "2016");
      eq(val("hd_e1_gpa"), "3.9/4.0");
    });
    await test("fills education 2 and keeps a missing GPA blank", () => {
      eq(val("hd_e2_school"), "City College");
      eq(val("hd_e2_degree"), "B.S.");
      eq(val("hd_e2_major"), "Mathematics");
      eq(val("hd_e2_end"), "2014");
      eq(val("hd_e2_gpa"), "");
    });
    await test("parses month/year values", () => {
      eq(OF.historyFill.monthYear("Dec 2025"), { year: 2025, month: 12 });
      eq(OF.historyFill.dateValue("Feb 2023", { type: "month" }, null), "2023-02");
    });
    await test("recognises repeated section headings", () => {
      eq(OF.historyFill.headingInfo("Previous Employer 2"), { type: "work", current: false, explicit: 2 });
      eq(OF.historyFill.headingInfo("Education 1"), { type: "edu", explicit: 1, rank: null });
    });
    await test("preserves a hand-edited history field", async () => {
      const company = fixtureEl.querySelector('[name="hd_p1_company"]');
      company.value = "Beta Labs (edited)";
      company.dispatchEvent(new Event("input", { bubbles: true }));
      company.dispatchEvent(new Event("change", { bubbles: true }));

      const fields2 = OF.matcher.matchFields(OF.parser.parseForm(fixtureEl), PROFILE);
      const byName2 = mapByName(fields2);
      OF.historyFill.plan(fields2, PROFILE);
      const report2 = await OF.filler.fillFields(fields2, PROFILE, {
        humanType: false,
        profile: PROFILE,
      });

      eq(val("hd_p1_company"), "Beta Labs (edited)");
      eq(val("hd_p1_title"), "Engineer");
      const f = byName2.get("hd_p1_company");
      const r = report2.find((x) => x.index === f.index);
      eq(r.reason, "history-edited");
    });

    unmount();
  }

  async function memoryGroup() {
    group("Site memory");
    mount(MEMORY, "Remembered corrections");
    const fields = OF.matcher.matchFields(parseNow(), PROFILE);
    const map = mapByName(fields);
    const d = field(map, "sm_first");
    const countryD = field(map, "sm_country");

    await test("normalizes hostnames", () => eq(OF.siteMemory.hostKey("www.Example.com."), "example.com"));
    await test("uses stable field keys", () => {
      eq(OF.siteMemory.keyInfo(d, 1).key, "name:sm_first");
      eq(OF.siteMemory.selectorFor(d.el), "#sm-first");
    });

    let entry;
    await test("builds a site-memory entry", () => {
      entry = OF.siteMemory.entryFor(d, { value: "Riley" }, 1, 1234);
      eq(entry.key, "name:sm_first");
      eq(entry.value, "Riley");
      eq(entry.selector, "#sm-first");
      eq(entry.profileKey, "firstName");
      eq(entry.updatedAt, 1234);
    });

    let store;
    await test("upserts and counts entries", () => {
      store = OF.siteMemory.upsertEntry({ version: 1, hosts: {} }, "www.example.com", entry);
      eq(OF.siteMemory.countEntries(store, "example.com"), 1);
    });
    await test("applies remembered values to blank fields", () => {
      const n = OF.siteMemory.applyEntries([d], OF.siteMemory.hostData(store, "example.com"));
      eq(n, 1);
      eq(d.memoryValue, "Riley");
    });
    await test("captures select option identity", () => {
      countryD.el.value = "us";
      eq(OF.siteMemory.snapshotOf(countryD), { value: "United States", optionValue: "us" });
    });
    await test("forgets a host", () => {
      eq(OF.siteMemory.forgetHostIn(store, "www.example.com"), 1);
      eq(OF.siteMemory.countEntries(store, "example.com"), 0);
    });
    await test("normalizes an empty store", () => {
      const s = OF.siteMemory.normalizeStore(null);
      eq(s.hosts, {});
      assert(s.version >= 1, "missing store version");
    });

    unmount();
  }

  async function trackerGroup() {
    group("Tracker");

    await test("exports CSV with quoted values", () => {
      const csv = OF.tracker.exportJobs([
        {
          company: "Acme, Inc.",
          title: "Engineer",
          url: "https://x",
          provider: "Ashby",
          location: "Remote",
          status: "saved",
          savedAt: "2026-01-01",
        },
      ], "csv");
      assert(csv.startsWith("company,title,url,provider,location,status,savedAt"), "unexpected CSV header");
      includes(csv, '"Acme, Inc."');
    });
    await test("exports JSON", () => {
      const parsed = JSON.parse(OF.tracker.exportJobs([{ company: "Acme" }], "json"));
      eq(parsed.length, 1);
      eq(parsed[0].company, "Acme");
    });
    await test("builds a record from page metadata", () => {
      const oldTitle = document.title;
      const meta = document.createElement("meta");
      meta.name = "company";
      meta.content = "Acme Corp";
      document.head.appendChild(meta);
      document.title = "Senior Engineer at Acme Corp";
      try {
        const rec = OF.tracker.buildRecord();
        eq(rec.company, "Acme Corp");
        eq(rec.title, "Senior Engineer");
      } finally {
        document.title = oldTitle;
        meta.remove();
      }
    });
    await test("detects a visible confirmation screen", () => {
      const success = document.createElement("div");
      success.id = "ofst-success";
      success.textContent = "Thank you for your application";
      success.style.cssText =
        "position:fixed;left:8px;top:8px;width:320px;height:40px;padding:8px;background:#fff;color:#000;z-index:99999";
      document.body.appendChild(success);
      try {
        eq(OF.tracker.detectSubmission(), true);
      } finally {
        success.remove();
      }
      eq(OF.tracker.detectSubmission(), false);
    });
  }

  // ---- rendering ------------------------------------------------------------
  function render(ms) {
    const passed = results.filter((r) => r.ok).length;
    const failed = results.length - passed;
    lastMs = ms;

    statPassEl.textContent = String(passed);
    statFailEl.textContent = String(failed);
    statTotalEl.textContent = String(results.length);
    statMsEl.textContent = String(ms);
    summaryEl.className = "summary " + (failed ? "bad" : "ok");
    summaryCopyEl.textContent = failed
      ? failed + " check" + (failed === 1 ? "" : "s") + " failed — see the details below."
      : "All checks passed. No profile data was read or written.";

    const groups = [];
    for (const r of results) {
      let g = groups.find((x) => x.name === r.group);
      if (!g) {
        g = { name: r.group, items: [] };
        groups.push(g);
      }
      g.items.push(r);
    }
    groupCountEl.textContent = groups.length + " group" + (groups.length === 1 ? "" : "s");

    resultsEl.textContent = "";
    if (!results.length) {
      const empty = document.createElement("div");
      empty.className = "empty";
      empty.textContent = "No checks ran.";
      resultsEl.appendChild(empty);
      return;
    }

    for (const g of groups) {
      const section = document.createElement("div");
      section.className = "group";

      const head = document.createElement("div");
      head.className = "group-head";
      const title = document.createElement("div");
      title.textContent = g.name;
      const count = document.createElement("div");
      count.className = "group-count";
      const groupPassed = g.items.filter((x) => x.ok).length;
      count.textContent = groupPassed + "/" + g.items.length;
      head.append(title, count);
      section.appendChild(head);

      for (const item of g.items) {
        const row = document.createElement("div");
        row.className = "check " + (item.ok ? "ok" : "bad");

        const icon = document.createElement("div");
        icon.className = "icon";
        icon.textContent = item.ok ? "✓" : "✕";

        const name = document.createElement("div");
        name.className = "check-name";
        name.textContent = item.name;

        row.append(icon, name);

        if (item.detail) {
          const detail = document.createElement("div");
          detail.className = "check-detail";
          detail.textContent = item.detail;
          row.appendChild(detail);
        }
        section.appendChild(row);
      }
      resultsEl.appendChild(section);
    }
  }

  function reportText() {
    const passed = results.filter((r) => r.ok).length;
    const lines = [
      "OpenFill self-test — " + passed + "/" + results.length + " passed in " + lastMs + " ms",
    ];
    let lastGroup = "";
    for (const r of results) {
      if (r.group !== lastGroup) {
        lastGroup = r.group;
        lines.push("", "[" + r.group + "]");
      }
      lines.push((r.ok ? "PASS  " : "FAIL  ") + r.name + (r.detail ? " — " + r.detail : ""));
    }
    return lines.join("\n");
  }

  async function copyReport() {
    const text = reportText();
    let copied = false;
    try {
      await navigator.clipboard.writeText(text);
      copied = true;
    } catch {}
    if (!copied) {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.style.position = "fixed";
      ta.style.left = "-9999px";
      document.body.appendChild(ta);
      ta.select();
      try {
        copied = document.execCommand("copy");
      } catch {}
      ta.remove();
    }
    const old = copyBtn.textContent;
    copyBtn.textContent = copied ? "Copied" : "Copy failed";
    setTimeout(() => {
      copyBtn.textContent = old;
    }, 1200);
  }

  // ---- runner ---------------------------------------------------------------
  async function runGroup(name, fn) {
    try {
      await fn();
    } catch (e) {
      group(name);
      record("group setup", false, e && e.message ? e.message : String(e));
      unmount();
    }
  }

  async function run() {
    if (running) return;
    running = true;
    runBtn.disabled = true;
    results.length = 0;
    summaryEl.className = "summary";
    summaryCopyEl.textContent = "Running the in-extension checks…";
    resultsEl.innerHTML = '<div class="empty">Running…</div>';
    fixtureEl.innerHTML = "";
    fixtureNameEl.textContent = "";

    const started = performance.now();
    try {
      const required = [
        "util",
        "config",
        "sites",
        "parser",
        "matcher",
        "filler",
        "historyFill",
        "siteMemory",
        "tracker",
      ];
      const missing = required.filter((k) => !OF || !OF[k]);
      if (missing.length) {
        group("Setup");
        await test("loads every required module", () => {
          throw new Error("missing " + missing.join(", "));
        });
      } else {
        await runGroup("Parser", parserGroup);
        await runGroup("Parser — hard layout", hardParserGroup);
        await runGroup("Matcher", matcherGroup);
        await runGroup("Filler", fillerGroup);
        await runGroup("Filler — duplicate mapping", duplicateGroup);
        await runGroup("Filler — category gating", categoryGroup);
        await runGroup("History", historyGroup);
        await runGroup("Site memory", memoryGroup);
        await runGroup("Tracker", trackerGroup);
      }
    } finally {
      unmount();
      render(Math.max(1, Math.round(performance.now() - started)));
      runBtn.disabled = false;
      running = false;
    }
  }

  runBtn.addEventListener("click", run);
  copyBtn.addEventListener("click", copyReport);
  run();
})();
