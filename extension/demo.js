/* OpenFill — packaged demo application.
 *
 * A realistic, fictional job application that runs the real parser, matcher,
 * filler, and history planner directly in the page. Chrome does not inject
 * content scripts into extension pages, so this demo deliberately calls the
 * same core modules instead of the floating panel. It uses a sample profile
 * defined below and never reads or writes the user's stored profile, answers,
 * API key, or application history. It makes no network requests.
 */
(function () {
  "use strict";

  const OF = window.__OF;
  const form = document.getElementById("demo-form");
  const fillBtn = document.getElementById("demo-fill");
  const clearBtn = document.getElementById("demo-clear");
  const statusEl = document.getElementById("demo-status");
  const demoBar = document.getElementById("demo-bar");
  const welcomeEl = document.getElementById("demo-welcome");
  const isWelcome = new URLSearchParams(location.search).get("welcome") === "1";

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
    gpa: "3.9/4.0",
    currentCompany: "Acme Corp",
    currentTitle: "Senior Engineer",
    yearsExperience: "8",
    skills: "JavaScript, Python, SQL",
    workCountries: "United States, Canada",
    workHistory: [
      {
        company: "Acme Corp",
        title: "Senior Engineer",
        start: "Jan 2021",
        end: "Present",
        summary: "Led platform reliability and developer tooling.",
      },
      {
        company: "Beta Labs",
        title: "Engineer",
        start: "Jun 2016",
        end: "Dec 2020",
        summary: "Built data pipelines and internal APIs.",
      },
      {
        company: "Gamma LLC",
        title: "Analyst",
        start: "Jul 2014",
        end: "May 2016",
        summary: "Analyzed supply and operations data.",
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
      "Northstar Labs is building developer tools that make complex workflows feel simple. I want to bring my platform reliability experience to that mission.",
  };

  function setStatus(text, kind) {
    statusEl.textContent = text;
    statusEl.className = "status" + (kind ? " " + kind : "");
  }

  function clearHighlights() {
    for (const el of form.querySelectorAll(".of-demo-filled")) {
      el.classList.remove("of-demo-filled");
    }
  }

  async function fillDemo() {
    if (!OF || !OF.parser || !OF.matcher || !OF.filler || !OF.historyFill) {
      setStatus("The OpenFill modules did not load. Reload the page and try again.", "warn");
      return;
    }

    fillBtn.disabled = true;
    fillBtn.classList.remove("pulse");
    if (welcomeEl) welcomeEl.hidden = true;
    clearHighlights();
    setStatus("Filling the application with the sample profile…");

    try {
      const fields = OF.matcher.matchFields(OF.parser.parseForm(form), PROFILE);
      OF.historyFill.plan(fields, PROFILE);
      const report = await OF.filler.fillFields(fields, PROFILE, {
        humanType: false,
        answers: ANSWERS,
        profile: PROFILE,
      });

      const byIndex = new Map(report.map((r) => [r.index, r]));
      let filled = 0;
      let blank = 0;
      for (const f of fields) {
        const r = byIndex.get(f.index);
        if (r && r.status === "filled") {
          filled++;
          if (f.el && f.el.classList) f.el.classList.add("of-demo-filled");
        } else {
          blank++;
        }
      }

      setStatus(
        "Filled " + filled + " fields. " + blank +
          " left blank by design — the sample profile has no value for them. Nothing was sent or saved.",
        "ok"
      );
      demoBar.scrollIntoView({ behavior: "smooth", block: "start" });
    } catch (e) {
      setStatus(
        "The demo could not fill the form: " + (e && e.message ? e.message : String(e)),
        "warn"
      );
    } finally {
      fillBtn.disabled = false;
    }
  }

  function clearDemo() {
    form.reset();
    clearHighlights();
    setStatus("Cleared. Click Fill this application to try the sample profile again.");
  }

  if (isWelcome && welcomeEl) {
    welcomeEl.hidden = false;
    fillBtn.classList.add("pulse");
    setStatus("OpenFill is installed. Click Fill this application to see it complete this fictional form.");
  }

  form.addEventListener("submit", (e) => {
    e.preventDefault();
    setStatus("This is a demo — submission is disabled.", "warn");
  });
  fillBtn.addEventListener("click", fillDemo);
  clearBtn.addEventListener("click", clearDemo);
})();
