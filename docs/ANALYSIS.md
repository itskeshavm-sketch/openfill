# Analysis: how commercial job-application copilots work (behavioral spec)

> Clean-room notes. Target observed: **Simplify Copilot – Autofill job applications** (Chrome Web Store, extension ID `pbanhockgagggenencehbnadejlgchfc`, version 3.1.12, published by Simplify Jobs Inc.). Behavior was inferred from the shipped package and its public site; **no vendor code, prompts, or selector data is copied into OpenFill.** All strings below are quoted as *evidence of behavior*, not as implementation source.

## 1. How the artifact was obtained

Website recon (passive CDP capture of `https://simplify.jobs/copilot` → REA evidence `ev_f837c06d…`, script analysis `ev_022832c5…`) identified the Chrome Web Store detail page; the CRX was then pulled from Google's official distribution endpoint (`clients2.google.com/service/update2/crx`, full parameter set required — a bare request returns `HTTP 204`) and unpacked locally by stripping the CRX3 header (`Cr24` magic, 4-byte version, 4-byte header length, payload = zip, artifact SHA `2ad575eed063ef9d1bb5e67e39dc17ede28ead1a7bf310d20d887a937995eefa`).

## 2. Package layout (v3.1.12)

| File | Size | Role |
|---|---|---|
| `manifest.json` | 2 KB | MV3; `*://*/*` host perms + all-frames content script |
| `background.js` | 2.2 MB | Service worker: API client, tracking, profile sync |
| `contentScriptMain.js` | 2.4 MB | Panel UI + form engine (loads `remoteConfig.json`) |
| `content-scripts/content.js` | 66 KB | Entry content script (document_end, all frames) |
| `content-scripts/panel-restore.js` + `pageScript.js` | 105 KB | Top-frame panel restore + main-world "trusted input" bridge |
| `remoteConfig.json` | 23.5 MB | The **site-adaptation database** (see §3) |
| `chunks/offscreen-*.js` + pdfjs/jszip/prosemirror chunks | ~0.9 MB | Offscreen document: PDF resume parsing, zip handling |

Key manifest facts: permissions `activeTab, alarms, cookies, contextMenus, offscreen, storage, unlimitedStorage, webNavigation, webRequest`; commands `Alt+Shift+S` (open) and `Alt+Shift+F` (autofill); `externally_connectable` to `*.simplify.jobs`, `*.village.do`, `*.village.ai`.

## 3. The `remoteConfig.json` database (the heart of the product)

Top-level sections: `ATS`, `Boards`, `resumeScoreCategories`, `resumeScoreKeywords`, `fieldCategories`, `fieldCategoryReadableNames`, `fieldNameAliases`, `fieldDependencies`, `jobListTables`, `render`, `workAuthLocationPatterns`, country/state dictionaries, and feature flags (`fullAIAutofillEnabled`, `bestEffortAnswersEnabled`, `copilotAnswerUnifiedEnabled`, `savedAnswersEnabled`, `jevRealtimeAutofillEnabled=false`, `inlineAnswerMinSize {minWidth:400, minHeight:80}`, `profileCorrectionPromptEnabled=false`).

### 3.1 Provider inventory
**58 provider keys**: ADP, ADP2, Amazon, Apple, AshbyHQ, Avature, BambooHR, BrassRing, BreezyHR, ByteDance, Comeet, Cursor, DayforceHCM, Dover, Eightfold, FreshTeam, Google, GovernmentJobs, Greenhouse, Gusto, HiBob, Homerun, IBM, ICIMS, Indeed, JazzHR, JobScore, Jobvite, Lever, LinkedIn, Mechanize, Meta, Naukri, Okta, OracleCloud, Paylocity, PhenomPeople, PinpointHQ, Polymer, Recruitee, Rippling, Roblox, SEEK, SaaSHR, SmartRecruiters, SuccessFactors, TalNet, Taleo, Teamtailor, Tesla, TikTok, TriNetHire, Uber, Ultipro, WORKDAY_DEGREE_VALUES, Waymo, Workable, Workday — **173 URL match patterns** total. Boards section: Handshake, Indeed, LinkedIn, Welcome to the Jungle (LinkedIn gets an injected "Apply with Autofill" overlay button on `/jobs/view/*` etc.).

### 3.2 Per-provider entry shape (illustrative — Greenhouse)
Each entry maps **canonical profile fields → ordered fallback XPath selector chains**, plus behavioral metadata:

```
"first_name": [ { "path": [ id-based XPath, name-based XPath,
                           label-text XPath with apostrophe/dash translate()
                           normalization and negations (not "referred", not in
                           contact modal, not the react-select combobox …) ],
                  "method": "react" } ]
```

Other keys on every provider: `urls` / `urlsExcluded` (globs), `embeddedPaths` (iframe detection), `trackedObjExtractors` (URL → job identity via `match/template/path/urlPattern`), `sourceKeys` (e.g. `utm_source`), `applyButtonPaths`, `submitButtonPaths`, `continueButtonPaths`, `submittedSuccessPaths` (verify "thank you / application received" text via normalized XPath), `fillInputGroupInterval` (500 ms throttle on Avature), `inputSelectors`, `trackedInputSelectors` (`fieldPath/inputPath/inputTextPath/optionsPath/labelPath` — one entry per *previously learned* field, their server-side “tracked inputs” teaching loop).

### 3.3 Fill-method vocabulary
`react, reactClick, dijit, jQuery, click, default, defaultWithoutBlur, blur, clearValue, setValue, muteAlert, scrollListboxToOption, selectCheckboxOrRadio, uploadResume, uploadCoverLetter, writeCoverLetter, tptEnableResume` — i.e., one framework-aware setter per widget family, plus action pipeline keys `allowFailure, condition, delay, event, eventOptions, method, path, removed, removedTime, skipFocusClick, skipOnEmptyValue, time, value, valueKey, valuePath, valueRequired, values`.

### 3.4 Normalization dictionaries
`fieldCategories` groups the canonical field keys (12 groups: Personal Information, Location, Documents, Education, Experience, EEO, Work Authorization, Social & Links, Other); `fieldCategoryReadableNames` lists ~170 aliases; `workAuthLocationPatterns` maps province/state names⇄codes for CA/UK/US; country abbreviation tables; a per-provider "degree values" table (`WORKDAY_DEGREE_VALUES`).

### 3.5 Panel render rules
`render`: excluded globs (recaptcha, hCaptcha, YouTube, Amazon, live.com, teams.microsoft.com), `minWidth 400 / minHeight 260`, and a `react-portal-mount-point` wait step.

## 4. Network surface (what the extension talks to)

`api.simplify.jobs`:
- `v2/candidate/me/resume/*` (upload, paginate), `v3/resume/score`
- `v2/candidate/me/tracker/job-posting` (+ `/applied`, `/applied_event`, `/sabre/*`) — cloud tracker
- `v3/copilot/answers`, `v2/candidate/me/copilot/answer/batch` — **server-side AI answers** (the extension never talks to a model directly — the LLM runs on Simplify's backend)
- `v2/candidate/me/copilot/autofill/feedback`, `copilot/tracked-inputs/report`, `tracked-inputs/v3` — the field-matching learning loop

Other hosts: `feedback.simplify.jobs` (feedback widget), `boar.simplify.jobs/capture/` (telemetry), `sabre.simplify.jobs`, LinkedIn Voyager endpoints (`profileView`, `skills`, `me`, `jobs/jobPostings`, `relationships/*` — profile import + networking tracking), `api.exp.welcometothejungle.com/graphql`, `api.lever.co/v0/postings` (job suggestions), `app.joinhandshake.com`, `village.ai/widget/v2` (embedded "Paths" widget).

Internal message/action names observed: `getProfile, fill, trackedObj, trackedInput, trackInput, trackError, saveUISettings, saveJobFromContextMenu, trackUnhandledSubmissions, openDebugPage, openWebPage, trackAnalyticsEvent…`; page-bridge message types `__SIMPLIFY_TRUSTED_INPUT_REQUEST__`, `__SIMPLIFY_AUTOMATION_RESPONSE__`, `__SIMPLIFY_AUTOMATION_PONG__`.

## 5. Behavioral summary (the spec OpenFill implements)

1. **Detect**: URL-glob provider match per frame (same page can host fillable iframes).
2. **Parse**: provider config (or generic DOM analysis) produces per-field descriptors: label + control + options + required + visibility.
3. **Map**: canonical profile keys bound to controls (deterministic first; for OpenFill, an LLM pass for leftovers — Simplify keeps its mapping human-curated server-side and teaches from user corrections).
4. **Fill**: framework-aware value injection (their: `react/dijit/…` methods; ours: native value setter + `input`+`change` events, typing simulation, select/radio resolution with state abbreviation handling, checkbox toggles, select option text matching), plus resume/cover-letter file attachment.
5. **Advance**: continue-button pathways between multi-page forms (their: per-provider `continueButtonPaths`; ours: user-driven clicking between steps).
6. **Success detect**: "thank you / application submitted" verification (their: XPath lists; ours: text + URL heuristics) → tracker record.
7. **Track**: job identity extraction from URL (their: `trackedObjExtractors`; ours: URL/title/body heuristics), applied/saved statuses, dashboard + export. Simplify syncs to their cloud; **OpenFill stores locally by design**.
8. **AI answers**: question roulette only for long free-text fields (theirs: inline panel above big textareas, `inlineAnswerMinSize` 400×80; OpenFill: explicit per-field AI fill + saved-answers overrides, BYOK).

## 6. What OpenFill deliberately does NOT replicate

- The 23 MB curated XPath database (clean-room: copied-by-behavior, not by data).
- Cloud sync of profiles/tracker and the telemetry/capture endpoints.
- LinkedIn Voyager profile/connection scraping.
- Their main-world "trusted input" bridge (we stay in content-script world; standard event synthesis is sufficient for the common frameworks).
