# OpenFill — agent notes

OpenFill is a **local-first, bring-your-own-key Manifest V3 Chrome extension** that
autofills job applications, imports resumes, keeps structured work/education
history, remembers per-site corrections, drafts free-text answers with the user's
AI provider, and tracks applications locally. It is a clean-room reimplementation
of the *behavior* of commercial autofill copilots; do not copy code, selectors,
prompts, or strings from those products.

Read this file before changing code. `README.md` is the user-facing overview;
`docs/` contains the behavioral spec, live-site audit, model log, and release
checklist.

## Non-negotiable product rules

- **Never invent facts.** AI may only use the profile, structured history, saved
  answers, and the full resume text. Unknown dates, GPAs, employers, schools,
  degrees, and summaries stay blank.
- **EEO / veteran / disability / sponsorship are never AI-inferred.** They are
  only filled from explicit profile values. Veteran and disability default to
  **“No”**, never **“Prefer not to say”**. Work authorization may only be changed
  when the user states it.
- **Never submit a real application.** Fill buttons only fill. No click on
  Apply/Submit, no synthetic submit events, no credential/account creation.
- **Local-first / no telemetry.** Everything is in `chrome.storage.local`. The
  only network call is the AI request to the endpoint the user configured.
- **BYOK.** The public build ships a keyless `src/secrets.js` stub. A local
  checkout may have live keys in the gitignored `extension/src/secrets.js`; never
  commit, print, package, or share that file.
- **No framework, no build step.** Plain classic scripts under `window.__OF`,
  loaded in manifest order. Keep modules namespaced and re-injection safe.
- Preserve the full master resume text as AI context. Structured profile fields
  are not the whole resume.

## Repository map

```
extension/
  manifest.json          MV3 manifest; content-script order matters
  popup.html/js          toolbar popup (opens the panel / options)
  options.html/js        Settings, profile, resume, history, saved answers,
                         Assistant chat
  dashboard.html/js      local application tracker + Find jobs + CSV/JSON export
  selftest.html/js       packaged in-browser diagnostics: real modules, memory fixtures
  demo.html/js           fictional full application; opens on install, local Fill button
  src/
    secrets.js           local-only keys (gitignored; public build uses a stub)
    util.js              DOM/storage/glob helpers; window.__OF.util
    config.js            profile schema, aliases, custom-field helpers
    providers.js         Mercury/Cline/Groq registry, provider-scoped models
    sites.js             ATS URL recipes
    llm.js               content-side AI client (HTTP happens in the SW)
    parser.js            DOM form parsing + label discovery
    parseResume.js       layout repair + deterministic resume -> profile parser
    history.js           work/education grounding, keys, sanitizers
    historyFill.js       repeated Previous Employer / Education block filling
    siteMemory.js        per-host correction memory, field keys, forget/merge
    assistant.js         assistant gaps, context, strict reply parsing, dates
    mapCore.js           shared AI mapping pipeline (options page + Node sim)
    zipLite.js           local PDF/DOCX/ZIP text extraction
    matcher.js           deterministic + LLM field mapping
    filler.js            React-safe value injection
    tracker.js           job record building + submission detection
    jobSearch.js         free job feeds, filters, ranking prompt + strict parser
    panel.js             floating panel UI + launcher pill
    content.js           orchestration, AI answers, tracking
    background.js        service worker: BYOK proxy, context menus, commands
tools/
  test-form.html         standard localhost sandbox (v4)
  test-form-hard.html    hard-mode sandbox (v5): same questions, new layout
  serve-test.js          serves / and /hard on http://localhost:8788
  e2e-*.js               real Chromium checks (see test matrix)
  test-*.js              plain Node unit checks
  build-release.js       public zip builder (keyless BYOK stub, sha256 sidecar)
  test-release.js        release zip checks
  audit-release-secrets.js  proves no local secret value reaches the build
  scrub-pii.js           swaps real personal data for fictional fixtures
  audit-history-pii.js   scans every history blob for personal data
  audit-live.js          read-only parser/matcher audit of a live page
  gen-icons.js           rasterizes the Page Fold PNGs (zero deps)
docs/
  ANALYSIS.md            behavioral spec distilled from the analyzed product
  LIVE-SITES.md          live ATS audit results and known gaps
  MODELS.md              provider/model testing log
  RELEASE.md             packaging, install, key handling, store checklist
```

## Runtime architecture

Content scripts run in this order (see `manifest.json`):

`secrets.js` → `util.js` → `config.js` → `sites.js` → `llm.js` → `parser.js` →
`matcher.js` → `filler.js` → `historyFill.js` → `siteMemory.js` → `tracker.js` →
`panel.js` → `content.js`.

- `content.js` scans the form, runs deterministic matching, optional LLM mapping,
  history planning, filling, AI answers, and submission tracking.
- `panel.js` injects its own CSS and DOM into the page. The panel is a fixed card;
  the launcher is a separate fixed `<button>`.
- `background.js` owns AI HTTP calls, resume file storage, fill broadcasts, context
  menus, commands, and the fill-report map. The service worker can sleep; content
  code must tolerate a missing response.
- `all_frames: true`; only the top frame shows UI. Frames parse their own forms.

## Storage keys

`profile`, `answers`, `fillCategories`, `settings`, `resumeFiles`, `jobs`,
`jobSearchPrefs`, `siteMemory`, `panelPosition`, `launcherPosition`, plus
options-page chat state.
Profile custom fields use `profile.customFields` definitions and flat
`profile.custom_<slug>` values.

`siteMemory` is keyed by hostname and stores field label/selector → value, with
select/radio option identity and learned custom-field metadata. **Forget this
site's mappings** removes the host entries. Corrections never overwrite existing
profile values, and EEO/work-auth values stay site-only.

## Job search (Find jobs)

`extension/src/jobSearch.js` is shared by the dashboard (`window.__OF.jobSearch`),
the service worker (`importScripts`) and Node tests (`require`). Keep it
dependency-free plain JS.

- Retrieval is deterministic and runs in the worker through the `jobsSearch`
  message. It queries Remotive, RemoteOK and Keenable's keyless public search.
  Keenable rejects keyless requests that target `linkedin.com`, and its
  site-scoped queries return blog/listing pages — use one general query with a
  quoted role and the header `X-Keenable-Title: OpenFill`.
- Only job-posting URLs pass `JOB_HOSTS`. Search/category pages and titles with
  no title/skill match are dropped. Location groups remove known US/UK/EU-only
  jobs from an India search while keeping `Remote`/`Anywhere`. Defaults: 45-day
  age cap, 12 rows per source, 30 displayed results.
- `buildRankMessages` sends a contact-scrubbed profile summary (email, phone
  and URLs replaced) plus at most `rankLimit` (15) jobs. `parseRankPayload`
  accepts only supplied ids or URLs, ignores invented rows and duplicates, and
  clamps scores to 0–100. The model must never be allowed to supply a URL.
- **Track** writes a normal `jobs` record with `status:"saved"` and
  `provider:"Job search · <source>"`, deduped by normalized URL. It never
  applies, submits, or creates an account.
- `prefs.endpoints` is a test-only override for local fixtures; the UI never
  writes it. `tools/e2e-jobs.js` combines it with a local HTTP server.

## Panel, launcher, and motion

All of this lives in `extension/src/panel.js` unless noted.

- `FORCE_FULL_MOTION = true` near the top bypasses the OS/Chrome
  `prefers-reduced-motion` preference so the full spring stays visible. Set it to
  `false` to honor the system setting. `.of-force-motion` is applied to both the
  panel and launcher roots; reduced-motion CSS is gated with
  `:not(.of-force-motion)`.
- The launcher pill is a **static CSS surface**: an opaque dark gradient, a
  masked specular rim, and a hover-only sheen. Do not add `backdrop-filter` or an
  SVG displacement filter to it. Those effects repaint on every scroll frame on
  busy host pages and were removed because they made the pill laggy. The pill
  also has no global pointer-tracking listener; the sheen is centered and only
  its opacity changes on hover.
- The pill and panel are the same object in two forms. Closing folds the card into
  the pill; opening unclips the pill footprint into the card.
- The open morph is a **clip-path unfold** (`of-unfold`, 340ms): start at the
  pill's footprint, reach the full card at 62%, then bloom the shadow. The dark
  card layer fades in over 220ms. Content staggers bottom-up (delays under
  100ms); the header fades last. This is deliberately not a scale/zoom. Motion
  is intentionally quick — total open ~350ms, close ~270ms, pill spring 360ms.
  Do not creep these durations back up without a reason.
- The panel header is draggable. A 4px movement threshold distinguishes a click
  (toggle body) from a drag (move panel). Drag end saves `panelPosition`; a
  500ms click suppression prevents an accidental toggle.
- The launcher pill is draggable too. It uses pointer capture, the same 4px
  threshold, viewport clamping, and saves `launcherPosition`. A click after a drag
  must not open the panel.
- When the panel is open and not dragged, the pill keeps its own position and the
  panel anchors its bottom-right corner to the pill's bottom-right corner before
  opening. If the panel was dragged while open, closing returns the pill to the
  panel's bottom-right corner. Morph geometry is computed from the actual pill
  box relative to the panel box, so the unfold/fold always starts at the pill even
  after clamping.
- Collapsing/expanding the body (header click or `+`/`−`) uses WAAPI height,
  padding, opacity, and a small translate: expand 250ms
  `cubic-bezier(.22,1,.36,1)`, collapse 190ms `cubic-bezier(.4,0,.2,1)`. The body
  stays mounted with `.of-body-anim` while closing. Finished animations are
  cancelled so `fill:both` cannot leak into the next toggle.
- Close/reopen preserves panel position, collapsed state, fill report, and a
  pending correction prompt. A teal attention dot marks a pending correction.
- The panel's **Settings** and **Applications** links must open through the
  worker (`openPage` message → `chrome.tabs.create`). A content script lives in
  a normal web page, and Chrome blocks top-level navigation from a page to a
  `chrome-extension://` URL with `ERR_BLOCKED_BY_CLIENT`. The popup can use plain
  links because it is itself an extension page.
- Panel/launcher z-index is `2147483546`. Keep host-page CSS from winning; the
  panel CSS is scoped under `#openfill-panel-root` / `#openfill-launcher-root`.
- The manifest is **least-privilege on purpose**: it requests only `storage`,
  `unlimitedStorage`, `contextMenus`, `scripting`, and host access. It must NOT
  request `tabs`, `webNavigation`, `activeTab`, `history`, `downloads`, or
  `cookies`. Host permissions alone still expose the active tab's URL and
  title, which is all the popup needs. `tools/e2e-form.js` asserts the
  permissions stay removed — do not re-add them.
- The content script excludes the Chrome Web Store pages
  (`chromewebstore.google.com`, `chrome.google.com/webstore`) so the
  extension never runs on itself.
- `docs/STORE.md` is the Chrome Web Store submission guide: listing copy,
  permission justifications, the data-usage disclosure answers, and the
  pre-upload checklist. `PRIVACY.md` is the published privacy policy. Keep both
  factually in sync with the code.

## Commands

There is no `package.json`; run the scripts directly with Node 18+.

```powershell
# local sandbox (keep running in one terminal)
node tools/serve-test.js
# http://localhost:8788/       standard
# http://localhost:8788/hard   hard-mode layout

# unit checks
node tools/test-providers.js
node tools/test-parse-resume.js
node tools/test-history.js
node tools/test-pdf.js
node tools/test-ziplite.js
node tools/test-assistant.js
node tools/test-site-memory.js
node tools/test-job-search.js

# built-in self-test: Settings -> Run the built-in self-test
# demo application: Settings -> Demo application, popup -> Demo, or self-test CTA
# (a fresh install opens demo.html?welcome=1 automatically; or open
#  extension/selftest.html / extension/demo.html directly;
#  no server, no headless Chrome)

# real Chromium E2E
node tools/e2e-form.js
node tools/e2e-form-hard.js
node tools/e2e-site-memory.js
node tools/e2e-assistant.js
node tools/e2e-jobs.js
node tools/e2e-options.js

# live mapping (needs keys / can rate-limit)
node tools/sim-mapping.js
node tools/audit-live.js <url>
```

Set `OF_EXT=dist/openfill-1.4.0` to run E2E against the packaged folder instead
of `extension/`. E2E scripts prefer Playwright's Chromium under
`%LOCALAPPDATA%\ms-playwright`; `e2e-options.js` accepts `CHROME=/path/to/chrome`
when branded Chrome 137+ refuses `--load-extension`.

Expected counts after a healthy change:

| Script | Checks |
|---|---|
| `e2e-form.js` | 193 |
| `e2e-form-hard.js` | 151 |
| `e2e-site-memory.js` | 73 |
| `e2e-assistant.js` | 58 |
| `e2e-jobs.js` | 18 |
| `test-job-search.js` | 53 |
| `test-release.js` | 37 |
| `extension/selftest.html` | 68 |

The E2E scripts exit nonzero on failure and print `FAIL …`; a pass prints
`ALL … PASSED (n)`. Do not “fix” a count by deleting assertions unless the
behavior was intentionally removed. The packaged self-test should report
68/68 in well under a second; it is the quick check, not a replacement for the
E2E suites. The demo application should fill its core fields and leave the
intentional blanks (gender, consent, expected compensation) empty.

## Release

```powershell
node tools/build-release.js
node tools/test-release.js
node tools/audit-release-secrets.js
```

Output: `dist/openfill-<version>/`, `dist/openfill-<version>.zip`, and
`.zip.sha256`. The builder walks `extension/` only, replaces
`src/secrets.js` with a keyless stub, and refuses a non-`x.y.z` version. Bump
`extension/manifest.json` before a public release. Never use `--with-secrets` for
a shared zip.

The public build must contain **no API keys**. `test-release.js` and
`audit-release-secrets.js` both prove it: the audit takes the real literals
from the local `extension/src/secrets.js` and confirms none of them survive
into the built folder or zip. It never prints a secret value, only counts.
`docs/STORE.md` is the Chrome Web Store submission guide.

After a change, run at least the relevant unit suite plus `e2e-form`,
`e2e-site-memory`, and `e2e-form-hard`; run `e2e-assistant` for AI/assistant
changes. Then rebuild, verify 37 release checks, rerun release E2E with `OF_EXT`,
and report the new SHA-256.

## Known gotchas

- **Reduced motion:** Windows may report animation effects off and Chrome may
  report `prefers-reduced-motion: reduce`. The local build intentionally forces
  full motion; tests/recordings must not assume reduced motion.
- **Headless/occluded Chrome throttles rAF and WAAPI.** For deterministic motion
  screenshots, pause the animation and set `currentTime`, or use a headed/focused
  page. Do not diagnose a motion bug from a throttled headless frame alone. The
  E2E scripts pass `--disable-background-timer-throttling`,
  `--disable-renderer-backgrounding`, and
  `--disable-backgrounding-occluded-windows` because the filler types per
  character; without them a fill can stall past the 90s timeout on a busy PC.
- **Workday** public applications often open at an account/sign-in wall. OpenFill
  intentionally does not create accounts or handle credentials.
- **Ashby education month selects** remain manual: structured education rows store
  years only.
- **Mercury rate limits** can fail `e2e-options` live checks with “Rate limit
  reached”; that is provider throttling, not a code regression. Use the offline
  assistant E2E and unit suites for deterministic coverage.
- **Secrets:** `extension/src/secrets.js` is gitignored and may contain live keys.
  Check `git status` before committing; never paste key values into chat or logs.
- **No personal data in the repo.** The test fixtures use fictional profiles
  only. `node tools/audit-history-pii.js` must pass; it checks every commit for
  non-placeholder emails and mobile numbers, and decompresses PDF/DOCX fixtures
  because their text lives in compressed streams. A real-to-fictional scrub
  needs a local `tools/pii-map.local.json` (gitignored, never committed); with
  that file present `node tools/scrub-pii.js --check` must report
  `0 file(s) changed`. If a fixture ever needs real-shaped data, invent it.
- **Chrome extension reload:** after editing `extension/`, reload the unpacked
  extension in `chrome://extensions` before manual testing.
- **Host-page CSS:** the panel is injected into arbitrary pages. Keep selectors
  scoped and avoid relying on host styles. `all_frames` means duplicate IDs can
  exist in iframes; only the top frame owns the UI.
- **No submit:** submission detection only observes thank-you/confirmation
  screens. Never add a code path that clicks Apply/Submit.

## Change checklist

1. Read the relevant module and its tests before editing.
2. Keep changes scoped and consistent with the existing plain-JS style.
3. Run `node --check` on edited JS files.
4. Run the relevant unit tests and all three core E2E suites.
5. For UI/motion changes, verify with a headed browser or deterministic frames.
6. Commit with an imperative subject and a body explaining the behavior change.
7. Rebuild the release, run `test-release.js`, run release E2E with `OF_EXT`,
   and update the reported SHA-256.

## Current state

- Extension version: **1.4.0** (check `extension/manifest.json`).
- Public release: `dist/openfill-1.4.0.zip` (keyless BYOK stub).
- HEAD and working tree: run `git log --oneline -5` and `git status --short`.
  Do not assume the release hash in an old chat is still current; rebuild after
  edits.
