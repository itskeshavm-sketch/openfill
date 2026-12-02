# Chrome Web Store submission guide

This is the checklist and copy for publishing OpenFill to the Chrome Web Store.
Everything here is derived from the actual build — no invented claims.

## 1. Build the upload artifact

```powershell
node tools/build-release.js
node tools/test-release.js
node tools/audit-release-secrets.js
```

Upload **`dist/openfill-<version>.zip`**. The zip has `manifest.json` at its
root, which is what the store expects. The builder walks `extension/` only and
replaces `extension/src/secrets.js` with a keyless stub, so **the upload
contains no API keys** — the store listing lets users paste their own key in
Settings.

`test-release.js` now also proves that *no value from your local
`extension/src/secrets.js` survives into the public build* — a stronger check
than scanning for `sk_…` patterns.

Never upload a zip built with `--with-secrets`.

## 2. Store listing fields

| Field | Value |
|---|---|
| Name | `OpenFill — Job Application Autofill (BYOK)` |
| Short description (max 132 chars) | `Local-first job application autofill. Bring your own AI key. Your resume never leaves your device.` |
| Category | `Productivity` |
| Language | English (United States) |
| Support email | `support@openfill.app` |
| Homepage | `https://github.com/openfill/openfill` |
| Privacy policy | `https://github.com/openfill/openfill/blob/main/PRIVACY.md` (host `PRIVACY.md` at a public URL and link that) |
| Version | `1.4.0` — the store requires a **higher** version than any previous upload |
| Size | ~190 KB |

### Hashtags

Use these for the store listing, the GitHub repo topics, and any announcement
post (X/Twitter, LinkedIn, Reddit, Hacker News, Product Hunt, Indie Hackers):

```
#jobapplication #autofill #chromeextension #jobsearch #jobseekers
#career #techjobs #hiring #recruiter #resumetips #ATS #workday
#greenhouse #lever #ashby #privacyfirst #opensource #bringyourownkey
#localfirst #notelemetry #productivity #browserextension #developertools
#AIjobs #remotejobs #jobapplicant #opensourceproject #privacy #BYOK
```

Short-form tag line for social posts:
`Fill job applications in seconds — local-first, bring your own AI key. #autofill #jobsearch #chromeextension #opensource #privacyfirst`

### Detailed description

```
OpenFill fills job application forms for you — locally, on your device, with
your own AI key.

Set up your profile and resume once, then fill applications in a couple of
clicks. OpenFill recognises form fields across Workday, Greenhouse, Lever,
Ashby, SmartRecruiters, iCIMS, Taleo, and dozens of generic ATS layouts,
plus it works on ordinary HTML forms.

WHAT IT FILLS

• Name, email, phone (including country codes), address, and location
• Education: school, degree, major, graduation year, GPA
• Experience: employer, job title, start/end dates, years of experience
• Links: LinkedIn, GitHub, portfolio, personal website, and other custom fields
• Your own saved answers to recurring questions

FIND JOBS

• Search Remotive, RemoteOK and a free public web index from the dashboard.
• Filter by target titles, skills, location and posting age.
• Ask your own AI provider to score the results against your profile — it can
  only rank the listings OpenFill already found, never invent one.
• Track a match into your application list with one click.

WHAT IT WILL NEVER DO

• Never submit an application. It fills fields; you press Submit.
• Never invent facts. Anything unknown stays blank.
• Never guess protected answers. Veteran status, disability status, EEO
  questions, and work authorisation are only filled from values you set
  explicitly, and default to "No" rather than "Prefer not to say".

YOUR DATA STAYS ON YOUR DEVICE

Everything is stored in your browser's local extension storage. OpenFill has no
servers, no accounts, no analytics, and no crash reporting. We never see your
resume, your profile, or your API key.

The only network requests OpenFill ever makes go to the AI provider you
configure, using the key you enter, and to the public job feeds when you press
Search jobs. Both happen only when you ask. If you never enter a key and never
search for jobs, OpenFill makes no network requests at all.

BRING YOUR OWN KEY

OpenFill is bring-your-own-key (BYOK). Paste a Mercury, Cline or Groq key in
Settings, or point it at any OpenAI-compatible endpoint. The public build ships
with no keys in it. Use a free model if you would rather not pay.

ALSO INCLUDED

• Import your resume from PDF, DOC, DOCX, TXT, or Markdown, and let AI map it
  into structured profile fields — you review every row before it is saved.
• Per-site memory: correct a field once and OpenFill remembers it for that
  site, and only that site.
• A floating panel you can drag anywhere, plus a keyboard shortcut
  (Alt+Shift+F) to fill from anywhere.
• A local application tracker with CSV/JSON export.
• An assistant that answers gaps in your application from your own resume.
• A built-in self-test and a demo application, so you can see it work before
  you trust it with a real form.

Open source, MIT licensed, and clean-room built. Read the source, run it
yourself, or build your own copy.
```

## 3. Data usage disclosure (store form)

The store asks what the extension collects. Answer honestly — OpenFill
collects nothing, but it *transmits* data when the user asks for AI help or a
job search:

| Store question | Answer |
|---|---|
| Do you collect or share user data? | **Yes** — see below. |
| Data type | User activity / web browsing (the form being filled, sent to the user's configured AI provider); for Find jobs, the search terms sent to public job feeds and a contact-scrubbed profile summary sent to that provider for ranking |
| Purpose | App functionality, AI assistance |
| Sold to third parties? | **No** |
| Used for advertising / credit / lending? | **No** |
| Used for unrelated purposes? | **No** |
| Encrypted in transit? | **Yes**, over HTTPS to the provider endpoint and job feeds |
| User can request deletion? | **Yes** — all data is local; clearing extension storage removes it |

This is the honest position: the developer receives nothing, but the extension
does send resume and field context to the AI provider the user chose, the
search terms to public job feeds, and the retrieved listings plus the
contact-scrubbed profile summary to that provider when the user asks for
ranking. The store requires all of that to be disclosed.

## 4. Permission justifications

The store asks you to justify each permission. OpenFill requests only what it
uses:

| Permission | Justification to paste |
|---|---|
| `storage` | Stores the user's profile, resume, saved answers, job-search preferences, and per-site corrections locally, in `chrome.storage.local`. |
| `unlimitedStorage` | Resume documents (PDF/DOCX) can exceed the default 5 MB extension storage quota. |
| `contextMenus` | Adds "Autofill with OpenFill" and "Track this job in OpenFill" to the page right-click menu. |
| `scripting` | Inserts the OpenFill panel and form logic into the page the user is filling, on demand. |
| Host access `http://*/*`, `https://*/*` | Reads the job application form fields so they can be matched to the user's profile, and contacts the public job feeds when the user presses Search jobs. Runs only in tabs the user is actively using. |

OpenFill deliberately does **not** request `tabs`, `webNavigation`, `activeTab`,
`history`, `downloads`, or `cookies`. Removing `tabs` and `webNavigation` was
a deliberate least-privilege change; `tools/e2e-form.js` asserts that they stay
removed and that host permissions still expose the tab URL and title.

## 5. Screenshots

The store needs at least one 1280×800 or 640×400 screenshot. Capture these
from the real UI:

1. The floating panel mid-form, showing the fill report.
2. Settings → Resume, showing the merged resume text and the
   **Download this reference text** button.
3. The demo application after a fill.
4. The application tracker (dashboard) with a couple of records.

Store listings with screenshots get materially more installs.

## 6. Before you upload

- [ ] `node tools/test-release.js` → `ALL RELEASE CHECKS PASSED (37)`
- [ ] `node tools/audit-release-secrets.js` → `RELEASE SECRET AUDIT PASSED`
- [ ] `node tools/e2e-form.js`, `e2e-form-hard.js`, `e2e-site-memory.js`,
      `e2e-assistant.js`, `e2e-options.js` all pass
- [ ] `node tools/build-release.js` → `keys: excluded (BYOK stub)`
- [ ] Bump `extension/manifest.json` version above any previous upload
- [ ] `PRIVACY.md` is published at a public URL and the listing links to it
- [ ] Unzip the artifact, load it unpacked, and confirm the panel, Settings,
      and popup open with no console errors
- [ ] Confirm the store listing's privacy answers match `PRIVACY.md`

## 7. After the upload

- Review usually takes a few days. Chrome rejects uploads that request
  excessive permissions or bundle remote code — OpenFill has neither.
- If they ask about the broad host permission, explain that an autofill
  extension must read the form fields of arbitrary job-application sites, and
  point at the least-privilege justification above.
- Publish the release notes, then tag the git commit.
