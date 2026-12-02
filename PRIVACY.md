# Privacy Policy for OpenFill

**Last updated:** December 2, 2026
**Applies to:** the OpenFill Chrome extension ("OpenFill"), published in the Chrome Web Store.

## Summary

OpenFill is a **local-first** extension. Your profile, resume, answers, and
corrections are stored only in your browser's local extension storage on your
own device. OpenFill has **no servers, no accounts, and no analytics**. We do
not collect, sell, rent, or share your personal information.

The only network requests OpenFill ever makes are the AI requests to the provider
**that you yourself configure** in OpenFill's Settings page, and the requests to
public job feeds used by **Find jobs** when you press **Search jobs**. Both
happen only when you ask for them. AI requests go directly from your browser to
the provider you chose, using the API key you entered; your key and your data
are never sent to us.

## What is stored, and where

| Data | Where it lives | Why |
|---|---|---|
| Profile (name, email, phone, address, education, work history) | `chrome.storage.local` on your device | To fill forms for you |
| Resume files and merged resume text | `chrome.storage.local` on your device | To give the AI your actual experience |
| Saved answers to common questions | `chrome.storage.local` on your device | To reuse your own answers |
| Per-site corrections ("remember this field") | `chrome.storage.local` on your device | To reuse corrections on that site only |
| Application tracker records | `chrome.storage.local` on your device | So you can export your own application list |
| Job-search preferences (titles, keywords, location) | `chrome.storage.local` on your device | To repeat the same search without retyping it |
| Your AI provider API key | `chrome.storage.local` on your device | To authenticate your own requests |

None of this is transmitted to us, because we operate no servers.

## What is sent to a third party

When you use an AI feature, OpenFill sends the following **to the AI provider
you configured** (for example Mercury, Cline or Groq), using **your** key:

- the relevant parts of your resume / profile that are needed for the answer,
- the label and current value of the form field being answered,
- your saved answers and corrections, when they help ground the answer.

When you use **Find jobs** and press **Search jobs**, the title, keywords and
location you typed are sent to the public job feeds OpenFill queries —
Remotive, RemoteOK and Keenable. These are ordinary search requests: they carry
no profile, resume, key, or device identifier beyond what any web request
includes. Keenable receives the header `X-Keenable-Title: OpenFill` so the
request is attributed to this app.

If you then press **Rank with AI**, OpenFill sends the retrieved job listings
and a short summary of your profile to your configured provider. Before the
summary leaves the browser, email addresses, phone numbers and URLs are removed
from the resume text. The model is asked only to score the supplied listings;
it cannot add a company or a URL to your results. Ranked jobs are stored in
`chrome.storage.local` only when you press **Track**.

OpenFill does not send your data to any other destination. The provider's own
privacy policy governs what happens to the data it receives.

If you never enter an API key, never use an AI feature and never press **Search
jobs**, OpenFill makes no network requests at all. OpenFill has **no telemetry,
no usage analytics, and no crash reporting**.

## Permissions and why we need them

| Permission | Why |
|---|---|
| `storage` | Keep your profile, resume, answers, and corrections on your device. |
| `unlimitedStorage` | Store resume documents (PDF/DOCX) that exceed the default extension storage quota. |
| `contextMenus` | Add "Autofill with OpenFill" and "Track this job in OpenFill" to the right-click menu. |
| `scripting` | Insert the OpenFill panel into the page you are filling, on your request. |
| Host access (`http://*/*`, `https://*/*`) | Read the job application form you are filling so OpenFill can match your profile to its fields, and contact the public job feeds when you press **Search jobs**. OpenFill only reads pages in tabs you are actively using. |

OpenFill does **not** request browsing history, and it does **not** run on
Chrome Web Store pages, `chrome://` pages, or any other browser-internal page.

## Your data stays on your device

- Everything is stored in `chrome.storage.local`, which lives in your browser
  profile on your machine. It is not synced anywhere by us.
- Uninstalling the extension removes the stored data.
- You can erase it at any time by clearing the extension's storage in
  `chrome://extensions` (the extension's **Details → Storage → Remove**), or by
  clearing the extension's site data in Chrome settings. Individual pieces —
  your API key, your resume files, your saved answers, and a single site's
  corrections — can also be cleared from OpenFill's own Settings page.
- Your API key stays on your device and is only used as an auth header for
  requests to the provider you configured.

## What OpenFill will never do

- It never submits an application for you. It only fills fields; you always
  press Submit yourself.
- It never invents facts about you. Unknown details stay blank, and protected
  categories (veteran status, disability status, EEO questions, work
  authorization) are only ever filled from values you explicitly set.
- It never invents job listings. **Find jobs** shows only listings returned by
  the feeds it queried; AI ranking can reorder and score them, not create them.
- It never applies to a job for you. Tracking a job only saves a local record.
- It never sells, rents, or shares your data.
- It never runs code downloaded from the internet. There is no remote code and
  no analytics endpoint.

## Children

OpenFill is not directed at children and is not intended for use by anyone
under 16. We do not knowingly collect information from children.

## Open source

OpenFill's source code is public. You can read exactly what it does with your
data, and you can build and run your own copy.

## Changes to this policy

If this policy changes, the updated version will be published at this URL with
a new "last updated" date, and the Chrome Web Store listing will point to it.

## Contact

Questions about this policy: **support@openfill.app** — or open an issue on the
project's public repository.
