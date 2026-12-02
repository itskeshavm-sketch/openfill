# OpenFill

**Local-first, open-source job-application autofill for Chrome (MV3, BYOK).**

OpenFill fills job applications on any website — with particular attention to the
URL families of common ATSs (Workday, Greenhouse, Lever, Ashby, iCIMS, Taleo,
Avature, SuccessFactors, BambooHR, SmartRecruiters, Jobvite, Eightfold and more) —
attaches your resume, drafts answers to open questions with **your own AI
provider**, records every application you submit locally, and exports it all.

It is a clean-room reimplementation of the *behavior* of commercial copilots
(Simplify Copilot was analyzed; see [`docs/ANALYSIS.md`](docs/ANALYSIS.md)) with an
original implementation, no cloud accounts, no telemetry, and no server dependency.

<p>
  <b>Keywords:</b>
  <code>#jobapplication</code> <code>#autofill</code> <code>#chromeextension</code>
  <code>#jobsearch</code> <code>#jobseekers</code> <code>#career</code>
  <code>#techjobs</code> <code>#hiring</code> <code>#recruiter</code>
  <code>#resumetips</code> <code>#ATS</code> <code>#workday</code>
  <code>#greenhouse</code> <code>#lever</code> <code>#ashby</code>
  <code>#privacyfirst</code> <code>#opensource</code> <code>#bringyourownkey</code>
  <code>#localfirst</code> <code>#no telemetry</code> <code>#productivity</code>
  <code>#browserextension</code> <code>#developertools</code>
  <code>#AIjobs</code> <code>#remotejobs</code> <code>#jobapplicant</code>
</p>

## Install as a Chrome extension

### Option A — Chrome Web Store (easiest)

1. Open the [Chrome Web Store](https://chromewebstore.google.com/) listing for
   OpenFill and click **Add to Chrome**.
2. Confirm **Add extension** in the Chrome prompt.
3. Pin it: click the puzzle-piece icon in the toolbar → pin **OpenFill**.
4. Open **Settings** → paste your AI provider key → **Test AI models**.
5. Visit any job application and press **Alt+Shift+F**, or click **⚡ Fill fields**
   in the floating panel.

### Option B — Load the release zip (no store account needed)

1. Download `openfill-<version>.zip` and unzip it.
2. Open `chrome://extensions` and turn on **Developer mode** (top right).
3. Click **Load unpacked** and select the unzipped folder — the one that
   contains `manifest.json`.
4. Pin **OpenFill** from the toolbar's puzzle-piece menu.
5. A fresh install opens the **demo application** automatically. Click
   **Fill this application** to watch a complete form populate from a sample
   profile — no server, no network, and no API key required.
6. Open **Settings** → pick **Mercury 3** (default), **Cline**, or **Groq** →
   paste that provider's API key → **Test AI models**.

### Option C — Build it yourself from source

```bash
git clone <this-repo> openfill
cd openfill
node tools/build-release.js   # -> dist/openfill-<version>/ and .zip
```

Then follow **Option B**, selecting `dist/openfill-<version>/`.

> **No API keys ship with the extension.** The public build replaces
> `src/secrets.js` with an empty stub, so every install starts in
> bring-your-own-key mode and your key never leaves your browser.

### Uninstalling

`chrome://extensions` → OpenFill → **Remove**. That deletes the extension's
local storage along with it — your profile, resume, answers and saved
corrections all live only in your browser.

## Highlights

- ⚡ **Generic autofill engine** — no 23 MB config needed: DOM-form parsing with
  label/aria/placeholder heuristics, alias matching, and an optional LLM mapping
  pass for fields it has never seen.
- 🧠 **AI answers** for long free-text questions, using any OpenAI-compatible
  endpoint. **Mercury 3 (Inception Labs)** is the default — fast and accurate;
  **Cline's free models** and **Groq's free tier** stay selectable in Settings.
  Credentials are stored per provider, so switching never loses another key.
  Tested list in [`docs/MODELS.md`](docs/MODELS.md).
- 📄 **Resume import**: pick several PDF/DOCX/DOC/TXT resumes and cover letters at
  once. Text is extracted locally (including subset-font PDFs via ToUnicode maps),
  one-line PDF text is repaired into readable sections, duplicate lines are merged
  into one master, and the newest resume auto-attaches to application uploads. A
  deterministic parser fills the highest degree and core profile fields even when
  every AI model is down. The full master text is kept as context for free-text
  answers, so resume details without a profile field are not lost.
- 🗂️ **Work and education history**: two job forms and two education forms by
  default, each capturing company, role, dates and what you did (or school,
  degree, major, years and GPA). Add more rows with one click, or let **AI fill
  work + education history** do it. AI rows are grounded against the resume:
  invented employers/schools/degrees are dropped and unstated dates, GPAs or
  summaries are left blank. Re-imports only fill blank fields and append new
  rows, never overwrite what you edited. On application forms, repeated
  **Previous Employer / Education** blocks are filled from the matching row
  (company, title, dates, contributions), including paired month/year dropdowns
  and plain-text section titles. Fields the resume does not state
  (CTC, reporting manager, reason for leaving) stay blank. Filling again
  refreshes the values OpenFill wrote, but never overwrites a hand edit.
- **Site correction memory**: after you fix a field OpenFill filled — or type
  into one it recognised but left blank, such as a GPA, postal code or expected
  CTC missing from your profile — the panel offers **Remember**. The
  correction is stored locally per hostname (field label/selector -> value) and
  reused on your next visit, with the exact select/radio option kept. When the
  profile has no value for that field yet, the button becomes **Remember & add
  to profile** and the value is added to your profile, so other sites and the
  Settings assistant know it too; existing
  profile values are never overwritten and EEO / work-authorization answers
  stay site-only. A recognised field with no built-in profile field at all
  (for example **Notice Period**, **LinkedIn Headline** or **Twitter/X**) is
  learned as a reusable **Additional field** with its own profile value. These
  fields are editable and removable in Settings, and consent/account controls,
  references/managers and unsupported controls are never turned into profile
  fields. **Forget this site's mappings** clears the site entries, and
  category switches still apply.
- 🎯 **Click a fill result to jump to it**: every row in the panel's fill report
  scrolls the page to that control and flashes it, so fields OpenFill could not
  answer are easy to finish by hand.
- 🫧 **Close and reopen the panel**: the **×** in the panel header folds it into
  a small OpenFill bubble at the same corner (Escape also closes it). Click the
  bubble to unfold the panel with the same report, correction prompt, size and
  position; the bubble gets a dot when a correction is waiting. The bubble uses
  a lightweight glass-styled surface and springs out of the panel corner on a
  short handoff.
  Hold and drag the bubble to park it anywhere in the viewport — it remembers
  where you left it and opens the panel around that spot.
  Reopening is a single morph: the pill's footprint unclips into the card while
  the panel content follows the moving edge, rather than the whole card zooming
  like a TV menu. Collapsing or expanding the header bar grows the body out of
  the header on the same spring instead of switching it on in one frame.
  This local build sets `FORCE_FULL_MOTION = true` in `extension/src/panel.js`,
  so the full morph still plays when Windows or Chrome reports
  **prefers-reduced-motion: reduce**; set it to `false` to honor the system
  setting with a shorter fade/scale instead.
- 💬 **Assistant in Settings**: chat naturally to add or correct facts ("I
  started college in May 1817 and finished in December 1819"). It sees your
  profile, structured history, saved answers, learned additional fields and the
  full merged resume text, applies updates to the forms immediately, auto-saves,
  and asks for high-value gaps such as date of birth. It can also create a new
  additional profile field when you state a fact that has no built-in key
  (for example "my notice period is 30 days"). It never accepts EEO fields from
  the model, never creates custom fields for EEO/consent/reference data, and
  only changes work authorization when you state it yourself.
- 📌 **Local application tracker**: detects submissions ("thank you" screens),
  records company/role/URL/provider, dashboard + CSV/JSON export.
- 🔎 **Find jobs**: the dashboard searches Remotive, RemoteOK and Keenable's free
  public web index, filters listings by your titles, skills, location and age,
  then asks your AI provider to score the top 15 against your profile. The model
  only ranks listings OpenFill already retrieved — it never invents a company
  or a URL — and any match can be tracked into Applications with one click.
- 🔒 **Privacy**: everything lives in `chrome.storage.local`. The only network
  calls are the AI request *you* configure and, when you press **Search jobs**,
  the public job feeds. No analytics, ever.

## Build a release

```bash
node tools/build-release.js   # dist/openfill-<version>.zip + .sha256
node tools/test-release.js    # manifest, referenced files, no API keys, hash
```

The public build replaces `extension/src/secrets.js` with a keyless stub, so the
manifest stays valid and every install starts with BYOK. `--with-secrets` is for
a personal local build only; never share that zip. Details and the store
checklist are in [`docs/RELEASE.md`](docs/RELEASE.md).

## Defaults and providers

| Provider | Base URL | Default model | Notes |
|---|---|---|---|
| **Mercury 3** | `https://api.inceptionlabs.ai/v1` | `mercury-3` | Default. Fast (~2s for a full profile mapping). `mercury-decide` is not a chat model and is never used. |
| **Cline** | `https://api.cline.bot/api/v1` | `nvidia/nemotron-3.5-super-vl:free` | Free-model option. Only ids that actually answer are offered first; the gateway advertises more than its upstream serves. |
| **Groq** | `https://api.groq.com/openai/v1` | `openai/gpt-oss-120b` | Free tier available. Keys start with `gsk_`; create one at `console.groq.com/keys`. Speech, TTS and guard ids are filtered out of the chat list. |

Model ids are provider-scoped: Cline ids are never sent to Inception Labs or
Groq, and Mercury ids are never sent to the Cline gateway. The model field also
accepts a custom id, so any other OpenAI-compatible endpoint can be used with
its own base URL/key.

## Find jobs

The dashboard's **Find jobs** tab searches three free, keyless sources:

| Source | What it supplies | Notes |
|---|---|---|
| **Remotive** | remote roles from `remotive.com/api/remote-jobs` | Its `search` parameter is unreliable, so OpenFill pulls the feed and filters locally. |
| **RemoteOK** | remote roles from `remoteok.com/api` | The first array element is a legal notice, not a job. |
| **Keenable** | individual postings from the free public web index | One general query; job-page URLs only. |

Retrieval is deterministic and runs in the service worker. OpenFill keeps only
job-posting URLs (LinkedIn `/jobs/view/`, Lever, Greenhouse, Ashby, Workable,
SmartRecruiters, Workday, Naukri, Shine, Indeed and similar), drops search and
category pages, removes off-topic titles, applies the 45-day age cap and keeps
at most 12 rows per source. Duplicate listings are collapsed by URL after
tracking parameters are removed.

**Rank with AI** sends only the top 15 listings plus a short profile summary to
the provider you configured. The summary is built from your titles, skills,
location, work history and education; email addresses, phone numbers and URLs
are stripped from the resume text before it leaves the browser. The reply parser
accepts only ids or URLs OpenFill supplied, ignores anything invented, and
clamps scores to 0–100. A ranked job can then be tracked into **Applications**
as a saved record — OpenFill never applies automatically and never creates an
account on a job board.

Live checks use fictional data so no personal profile is required:
`node tools/test-job-search.js` runs the feed/normalization/filter/parser suite
offline, and `node tools/e2e-jobs.js` stands up local fake feeds plus a fake
OpenAI-compatible provider to exercise the real dashboard end to end.

## Tests

```bash
node tools/test-providers.js      # provider registry + cross-provider isolation
node tools/test-parse-resume.js   # deterministic parser, glued-PDF + PDF fixtures
node tools/test-history.js        # AI history grounding: no invented rows/dates
node tools/test-pdf.js            # PDF text extraction
node tools/test-ziplite.js        # DOCX/ZIP extraction
node tools/test-assistant.js      # assistant gaps, context, JSON/date validation, custom fields
node tools/test-site-memory.js    # per-host field keys, merge/forget, option reuse, learned fields
node tools/test-job-search.js     # job feeds, dedupe, location/age filters, strict rank parser
node tools/test-release.js        # public zip: manifest, referenced files, no API keys, sha256
node tools/sim-mapping.js         # live mapping: A skip, B blank profile, C offline
node tools/e2e-options.js         # real Chromium: provider switch, file import, save
node tools/e2e-form.js            # real Chromium: 193 checks across the full sandbox form
node tools/e2e-form-hard.js       # real Chromium: 151 checks on the hard-mode layout
node tools/e2e-site-memory.js     # real Chromium: 73 checks for jump-to-field, remember -> reuse -> forget
node tools/e2e-assistant.js       # real Chromium + fake provider: 58 checks for chat auto-apply
node tools/e2e-jobs.js            # real Chromium + fake feeds/provider: 18 checks for search, rank, track
node tools/audit-live.js <url>    # read-only parser/matcher audit of a live application page
node tools/audit-history-pii.js   # assert no personal data in the tree or any commit
```

`tools/audit-live.js` is the real-site check: it seeds a profile, loads a public
application page with the unpacked extension, and reports which fields the
parser/matcher recognise. It never clicks Fill and never submits. Results and
known ATS gaps are in [`docs/LIVE-SITES.md`](docs/LIVE-SITES.md).

**Settings → Run the built-in self-test** opens `extension/selftest.html`, a
packaged diagnostics page that loads the real parser, matcher, filler, history
planner, site-memory helpers, and tracker against fixtures built in memory. It
runs in a fraction of a second, needs no localhost server or headless browser,
makes no network or AI calls, and never reads or writes your profile, saved
answers, API key, or application history. Use it for a quick check; the E2E
suites remain the exhaustive coverage. The page also links to the demo
application at the top.

**Settings → Demo application** opens `extension/demo.html`, a realistic
fictional application with a **Fill this application** button. It also opens
automatically on a fresh install, and is linked from the toolbar popup and the
self-test page. It runs the same parser, matcher, filler, and history planner
directly in the page against a sample profile, so you can see a complete form
populate without a localhost server. Chrome does not inject content scripts into
extension pages, so the demo uses the core directly instead of the floating
panel. It never reads or writes your stored profile, answers, key, or job
history.

`tools/test-form.html` is the localhost sandbox: run
`node tools/serve-test.js` and open `http://localhost:8788`. It exercises every
supported control type, profile category, repeated employer/education block,
work-authorization and EEO rule, saved answer, AI-only textarea, and the edge
cases OpenFill must leave alone. `tools/e2e-form.js` seeds a full profile to
verify the deterministic pass; the AI-only textareas are documented for a
separate manual **✨ Fill with AI answers** pass.

`tools/test-form-hard.html` is the hard-mode variant at
`http://localhost:8788/hard`: the same questions, but the sections and repeated
employer/education blocks are deliberately out of order, the address block sits
in a sidebar, Apply/Clear live in the header instead of below the form, and
labels use wrapping `<label>`, `aria-label`, `aria-labelledby`, preceding text
and table cells instead of one consistent pattern. `tools/e2e-form-hard.js` seeds the same profile and verifies all 151
checks against that layout, including Previous Employer 3 → Dyson, Employer 2 →
Welspun, Previous Employer 1 → McCain, and Previous Employer 4 staying blank.

`tools/e2e-site-memory.js` uses trusted CDP keyboard input to edit filled
fields, then proves the correction is stored per hostname, reused after reload,
gated by category, and removed by **Forget this site's mappings**. It also
proves that a recognised field with no profile field (LinkedIn Headline) and a
novel select (Notice Period) become reusable custom profile fields under
**Additional fields**.

`tools/e2e-options.js` uses Playwright's Chromium if present (branded Chrome 137+
ignores `--load-extension`); set `CHROME=/path/to/chrome` to override.
`tools/e2e-assistant.js` runs fully offline with a local fake
OpenAI-compatible server, so it never burns a provider key: it checks the gap
greeting, resume context in the system prompt, chat-driven profile/history
updates, persistence and EEO rejection. `tools/e2e-jobs.js` uses the same
offline pattern — local fixtures stand in for Remotive, RemoteOK, Keenable and
the provider — and drives the real dashboard through search, AI ranking and
tracking.

## Keyboard shortcuts (commands)

| Shortcut | Action |
|---|---|
| `Alt+Shift+F` | Autofill current page |
| `Alt+Shift+S` | Open the popup |

## Repository layout

```
extension/
  manifest.json        — MV3 manifest
  src/
    util.js            — DOM/storage/glob utilities
    config.js          — profile schema + label alias vocabulary
    providers.js       — Mercury/Cline/Groq registry, provider-scoped model lists
    sites.js           — ATS URL pattern recipes (our list)
    llm.js             — content-side client (HTTP happens in the SW)
    parser.js          — form parsing + label discovery
    parseResume.js     — layout repair + deterministic resume → profile parser
    history.js         — work/education history grounding, keys and sanitizers
    historyFill.js     — fills repeated Previous Employer / Education blocks
    siteMemory.js      — per-host correction memory, field keys, forget/merge
    assistant.js       — assistant gaps, context, strict reply parsing, dates
    mapCore.js         — shared AI mapping pipeline (options page + Node sim)
    zipLite.js         — local PDF/DOCX/ZIP text extraction
    matcher.js         — deterministic + LLM field mapping
    filler.js          — React-safe value injection
    tracker.js         — job record building + submission detection
    jobSearch.js       — free job feeds, filters, ranking prompt + strict parser
    panel.js           — floating panel UI
    content.js         — orchestration, AI answers, tracking
    background.js      — service worker: BYOK LLM proxy, context menus, commands
  popup.html/js        — toolbar popup
  options.html/js      — sidebar settings + Assistant chat, profile, resume, answers
  dashboard.html/js    — application list, Find jobs, CSV/JSON export
  selftest.html/js     — packaged in-browser diagnostics against memory fixtures
  demo.html/js         — fictional full application with a local Fill button
  icons/               — Page Fold mark: logo.svg, logo-glyph.svg, generated PNGs
tools/
  gen-icons.js         — rasterizes the Page Fold PNGs (zero deps)
  test-form.html       — standard localhost sandbox (v4)
  test-form-hard.html  — hard-mode sandbox (v5): same questions, new layout
  serve-test.js        — serves / and /hard on http://localhost:8788
  audit-live.js        — read-only parser/matcher audit of a public application page
  build-release.js     — public zip builder (keyless BYOK stub, sha256 sidecar)
  test-release.js      — release zip checks: manifest, files, no keys, hash
docs/
  ANALYSIS.md          — behavioral spec distilled from the analyzed product
  LIVE-SITES.md        — live ATS audit results, fixes and known gaps
  MODELS.md            — provider/model testing log
  RELEASE.md           — packaging, install and key-handling checklist
LICENSE                — MIT
```

## Clean-room statements

- No Simplify code, selectors, prompts, or strings were copied. The analyzed
  product's *behavior* (see `docs/ANALYSIS.md`) guided an original design.
- Names/identifiers in this repo ("OpenFill", schema keys, class names) are new.
- Trademarks of the analyzed vendor belong to their owner; they are mentioned in
  docs for identification only.

## License

MIT — see [LICENSE](LICENSE).
