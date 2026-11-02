# Model notes: free-model testing log (for OpenFill's BYOK defaults)

User constraint: **only `:free` models**. All testing done via the OpenAI-compatible
**Cline gateway** (`https://api.cline.bot/api/v1`). The gateway wraps responses in
`{"data": {"choices": [...], "usage": {...}}}` — OpenFill's service worker normalizes
this (`j.data ? j.data : j`), so any standard OpenAI server also works.

## Verified working (2026-11-02)

| Model | State | Notes |
|---|---|---|
| `nvidia/nemotron-3.5-super-vl:free` | ✅ 200 | reasoning-capable; `message.reasoning` separately from `content`; ~$0 cost in `usage.cost` |
| `openrouter/free` | 200 | routed pool "free for all" |
| `liquid/lfm-2.5-2.6b:free` | 200 | small, fast |
| `cohere/north-mini-code:free` | 200 | works |
| `google/gemma-4-31b-it:free` | ⚠️ 500 | upstream OpenRouter **429 rate limit** at test time |
| `recursive/flint-v1.0:free` | ⚠️ 500 | OpenRouter 429 |
| `thinkingmachines/inkling-small:free` | ⚠️ 500 | OpenRouter 429 |
| `xingchen-agi/xing4.0-29b-a4b:free` | ⚠️ 500 | 429 |

**Key tuning lesson:** reasoning models spend visible budget on hidden reasoning —
small `max_tokens` (e.g. 16) yields `500 "empty response content"` from the gateway.
OpenFill defaults to `max_tokens: 900` for answers and low-but-safe values for mapping.

> Answer to the earlier "did it work for mercury 2.5?" question: **no, not with
> this key.** Two paths tested:
> 1. Direct Inception Labs (`https://api.inceptionlabs.ai/v1`): `/models` lists
> `mercury-2/2.5/3/decide`, but every **real** completion attempt returned **401** —
> the pasted key is not valid there.
> 2. Via the Cline gateway (`inception/mercury-2.5`): the gateway *routed* the
> request (no 401), but returned `500 empty response content` — and it is a
> **paid-tier** model, so under the free-only rule it is excluded regardless.

## Rotation reminder

The key used for testing was pasted into a chat session; **rotate it** if it was
yours. OpenFill stores keys in `chrome.storage.local` on-device and sends them only
to the base URL you configure.
