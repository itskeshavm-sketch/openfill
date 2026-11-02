# Provider & model notes

OpenFill talks to any OpenAI-compatible `/chat/completions` endpoint. Two
providers are built in and their credentials are stored independently:

| Provider | Base URL | Default model | Role |
|---|---|---|---|
| **Mercury 3** (Inception Labs) | `https://api.inceptionlabs.ai/v1` | `mercury-3` | Default — fast and accurate |
| **Cline gateway** | `https://api.cline.bot/api/v1` | `nvidia/nemotron-3.5-super-vl:free` | Free-model option |

The model field accepts a custom id, so other OpenAI-compatible servers work
too. Switching providers in Settings preserves the other provider's key, base
URL and model (`settings.providerConfigs`).

## Provider isolation (hard rule)

Model ids do not cross providers:

- Cline ids (`…:free`) are **never** sent to Inception Labs.
- Mercury ids are **never** sent to the Cline gateway.
- `mercury-decide` is a decision model, not a chat model. It rejects
  `/chat/completions` with `Model must be one of the following: mercury,
  mercury-2, mercury-2.5, mercury-3…`, so it is filtered out of the chat list
  and never used as a fallback.

`src/providers.js` owns the registry, `liveModelsFor()` filtering and
`alternatesFor()` fallback order. The service worker and options page both use
it, so the boundary cannot drift.

## Mercury 3 — verified live (2026-11-02)

| Check | Result |
|---|---|
| `GET /models` | `mercury-3`, `mercury-decide` |
| `PONG` chat | ✅ 0.6s |
| Full mapping prompt | ✅ 1.8s, valid JSON updates |
| `mercury-decide` chat | ❌ HTTP 400 model validation (expected) |

Mercury is a paid API (BYOK). It is the default because the mapping prompt
answers in under ~2 seconds and the model is stable, which removes the retry
ladder that the Cline free tier needs.

## Cline gateway — free-model testing log

All testing via `https://api.cline.bot/api/v1`. The gateway wraps responses in
`{"data": {"choices": [...], "usage": {...}}}`; OpenFill normalizes this
(`j.data ? j.data : j`), so a standard OpenAI server also works.

| Model | State | Notes |
|---|---|---|
| `nvidia/nemotron-3.5-super-vl:free` | ✅ 200 | reasoning-capable; `message.reasoning` separately from `content` |
| `cohere/north-mini-code:free` | ✅ 200 | fast, reliable mapper |
| `nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free` | ✅ 200 | slower but correct |
| `nvidia/nemotron-3-ultra-550b-a55b:free` | ⚠️ flaky | strong when up; upstream has multi-hour outages |
| `openrouter/free` | ⚠️ pool | routed "free for all" pool |
| `liquid/lfm-2.5-2.6b:free` | ⚠️ small | answers, less reliable extraction |
| `google/gemma-4-31b-it:free`, `recursive/flint-v1.0:free`, `thinkingmachines/inkling-small:free`, `xingchen-agi/xing4.0-29b-a4b:free` | ❌ 500 | OpenRouter rate limits at test time |

The gateway advertises more ids than its upstream can serve. OpenFill's curated
Cline list contains only ids that actually answer; unvetted live ids are placed
last in the ladder and never used for Mercury.

## Request-shape lessons

1. **Tiny prompts are healthy; big mapping prompts are not.** On the same
   gateway minute, `super-vl`, `cohere` and `nano` answered `PONG` in ~1s but
   returned `500 "empty response content"` for a verbose 34-field schema plus a
   2,400-char chunk. A **terse schema + 1,200-char chunk + 700 output tokens**
   returns real mapping JSON in 4–6s on Cline and ~2s on Mercury.
2. **The import must not depend on the provider.** `src/parseResume.js` runs
   first and fills 20 fields from facts literally present in the text — name,
   email, phone/country code, LinkedIn/GitHub, city/country, highest degree with
   its own school/major/year, GPA, current employer/title, years, skills. AI only
   runs when an **essential** field (name/contact/location/education/current
   role) is still blank, and only on core resume fields. Address, birthday,
   preferred name, portfolio/website and work authorization are never AI-filled;
   EEO/veteran/disability/sponsorship are never inferred. A typical resume is
   therefore parsed completely with zero AI calls.
3. **One-line PDF text is repaired before dedupe.** `repairLayout()` splits
   glued headings, date ranges and camel-case seams, so the same facts extracted
   from several resume variants collapse into one clean master text. The full
   master is stored in `profile.resumeText` and passed to AI answers as context,
   so resume details without a dedicated profile field are still available.

## Rotation reminder

Any key pasted into a chat session should be rotated. OpenFill stores keys in
`chrome.storage.local` on-device and sends them only to the base URL configured
for that provider.
