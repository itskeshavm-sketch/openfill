# OpenFill

**Local-first, open-source job-application autofill for Chrome (MV3, BYOK).**

OpenFill fills job applications on any website — with particular attention to the
URL families of common ATSs (Workday, Greenhouse, Lever, Ashby, iCIMS, Taleo,
Avature, SuccessFactors, BambooHR, SmartRecruiters, Jobvite, Eightfold and more) —
attaches your resume, drafts answers to open questions with **your own free AI
models**, records every application you submit locally, and exports it all.

It is a clean-room reimplementation of the *behavior* of commercial copilots
(Simplify Copilot was analyzed; see [`docs/ANALYSIS.md`](docs/ANALYSIS.md)) with an
original implementation, no cloud accounts, no telemetry, and no server dependency.

## Highlights

- ⚡ **Generic autofill engine** — no 23 MB config needed: DOM-form parsing with
  label/aria/placeholder heuristics, alias matching, and an optional LLM mapping
  pass for fields it has never seen.
- 🧠 **AI answers** for long free-text questions, using any OpenAI-compatible
  endpoint. Defaults ship with **`:free` models only** (tested list in
  [`docs/MODELS.md`](docs/MODELS.md)).
- 📄 **Resume import**: pick several PDF/DOCX/DOC/TXT resumes and cover letters at
  once. Text is extracted locally (including subset-font PDFs via ToUnicode maps),
  duplicate lines are merged into one master, and the newest resume auto-attaches
  to application uploads. A deterministic parser fills core profile fields even
  when every free AI model is down.
- 📌 **Local application tracker**: detects submissions ("thank you" screens),
  records company/role/URL/provider, dashboard + CSV/JSON export.
- 🔒 **Privacy**: everything lives in `chrome.storage.local`. The only network
  call is the one *you* configured for AI. No analytics, ever.

## Install (Load unpacked)

1. Open `chrome://extensions`, enable **Developer mode**.
2. **Load unpacked** → select the `extension/` folder.
3. Click the puzzle piece → pin **OpenFill**.
4. Open OpenFill **Settings** → pick a `:free` model → **Test AI models** (this
   local build has its key pre-wired in `src/secrets.js`).
5. Fill in your profile (or **Import JSON**), pick your resume files, then visit
   any job application (e.g. pick any posting on a Greenhouse board) and press
   **Alt+Shift+F** or click **⚡ Fill fields** in the floating panel.

## Defaults that respect your constraint

Base URL: `https://api.cline.bot/api/v1` · default model
`nvidia/nemotron-3.5-super-vl:free` · fallback picks `openrouter/free`,
`liquid/lfm-2.5-2.6b:free`, `cohere/north-mini-code:free`. The model list button
hides non-free models unless you explicitly unlock them in settings.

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
    sites.js           — ATS URL pattern recipes (our list)
    llm.js             — content-side client (HTTP happens in the SW)
    parser.js          — form parsing + label discovery
    matcher.js         — deterministic + LLM field mapping
    filler.js          — React-safe value injection
    tracker.js         — job record building + submission detection
    panel.js           — floating panel UI
    content.js         — orchestration, AI answers, tracking
    background.js      — service worker: BYOK LLM proxy, context menus, commands
  popup.html/js        — toolbar popup
  options.html/js      — settings: connection, profile, resume, answers, categories
  dashboard.html/js    — application list + export
  icons/               — generated (tools/gen-icons.js)
tools/
  gen-icons.js         — regenerates icons (no binary assets in git)
docs/
  ANALYSIS.md          — behavioral spec distilled from the analyzed product
  MODELS.md            — free-model testing log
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
