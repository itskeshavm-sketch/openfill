# Live-site field audit

OpenFill's sandbox proves the fill pipeline; live ATS pages prove the parser and
matcher against markup we did not write. `tools/audit-live.js` loads a public
application page with the unpacked extension and runs the same parser,
deterministic matcher and repeated-block planner the **Fill fields** button uses.
It **never clicks Fill and never submits an application**.

```bash
node tools/audit-live.js https://boards.greenhouse.io/figma/jobs/5813967004
node tools/audit-live.js <url> --profile=tools/sample-test-profile.json --json
node tools/audit-live.js <url> --selects   # dump raw select labels/options
node tools/audit-live.js <url> --dom       # dump headings + ancestor chains for odd controls
```

The audit seeds the profile from `tools/sample-test-profile.json` by default.
Use `--profile=` to point at another `{ "profile": { ... } }` export. The
extension's storage is temporary and deleted when the run ends.

## Snapshot (2026-11-03)

| ATS | Page | Fields | Mapped | Left manual |
|---|---|---:|---:|---|
| Greenhouse | Figma — Distribution Partner Manager | 19 | 13 | 6 |
| Lever | 90 Seconds — General Application | 10 | 9 | 1 |
| Ashby | Plaid — Software Engineer, Full Stack | 19 | 12 | 7 |
| Workday | Applied Materials — Software Engineer | 0 | 0 | account wall |

The default audit profile is resume-derived and has no structured history, so
the Ashby row counts the two year selects as manual. With a profile that has
education history, both year selects are planned as well (14 mapped / 5 manual).

What the manual fields were:

- **Greenhouse**: resume upload (handled separately by the file-attach path),
  "Why do you want to join Figma?", pronouns, additional information, intended
  work location, and "Have you ever worked for Figma before?". These are
  employer-specific questions; they are either free text or should be answered
  by the candidate. Typing an answer offers **Remember**.
- **Lever**: one free-text question ("What would you love to do at 90
  Seconds?"). Every identity, contact, company and URL field mapped.
- **Ashby**: resume upload, an optional text-message consent radio, and the
  education start/end month+year dropdown pairs. Ashby renders those as
  unlabelled paired `<select>` elements; the parser recognises the month and
  year option lists and labels them **Start Date month/year** and **End Date
  month/year**. The education section title is a plain label rather than a
  heading; a label-aware boundary pass now recognises it, so the planner fills
  School, Degree, Field of Study, Start Date year and End Date year from
  education row 1. The month selects stay manual because education history
  stores years, not months. Name, Location, GitHub, school, degree, major,
  company, LinkedIn, portfolio and website all mapped.
- **Workday**: the public application URL opens at step 1 of 6, "Create
  Account/Sign In". OpenFill does not create accounts or touch credentials, so
  there is nothing to parse until the candidate signs in. Once the actual form
  step is visible, the normal fill path applies.

## Fixes driven by this audit

- Bare **Name** and **Location** labels map to full name and current city
  (exact matches only; "Username", "Company Name" and "Work Location" are not
  caught).
- Bare **GitHub** maps to the GitHub profile URL instead of falling through to
  a generic website.
- A bare **Location** inside a repeated employer block is kept manual, so a
  previous employer's work location is never filled with the candidate's
  current city.
- Repeated work/education blocks now refresh values OpenFill wrote on an earlier
  Fill pass without overwriting a hand edit.
- Paired month/year `<select>`s are detected by their option lists, not by
  vendor markup, so the year select no longer inherits the month select's option
  text as its label. Work-history dates fill the month and year separately.
- Plain-text section titles (`label`/`span`) are recognised as history
  boundaries, and unnumbered repeated education entries get sequential rows.
  This unlocks Ashby's education block without vendor-specific selectors.

## Known gaps

- **Workday's account wall** is a product boundary, not a selector bug. The
  extension should not create accounts or handle passwords.
- **Education month selects** stay manual because structured education rows
  store start/end years only.
- **Employer-specific free-text questions** are intentionally left for the
  candidate or the AI-answers pass. They are not profile facts.
- **File uploads** are attached by the stored-resume path, not by the text
  matcher.
- **Consent, EEO and work-authorization** answers remain explicit: consent is
  never checked automatically, veteran/disability default to "No" only where a
  plain negative option exists, and work authorization changes only when the
  profile states it.
