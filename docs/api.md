# API Reference

The vngpu HTTP API is a strict superset of OpenAI's `/v1/chat/completions`
and `/v1/models`. Anything that works against `api.openai.com` works
against `api.vngpu.vn` with the URL swapped. The extras are headers and a
`vngpu` field in the response.

## Base URLs

| Region | URL                       | Use when                              |
| ------ | ------------------------- | ------------------------------------- |
| Anycast | `https://api.vngpu.vn`   | You don't care which region (default) |
| Hanoi  | `https://hn.api.vngpu.vn` | You need to pin for latency           |
| HCMC   | `https://hcm.api.vngpu.vn`| You need to pin for latency           |

The Anycast hostname routes to the closest region but can flip during
failover. For a voice agent that lives in HCMC, pin to `hcm.api.vngpu.vn`
explicitly — a 30-ms region flip during a customer call is worse than
99.9% region uptime.

## Authentication

All endpoints (except health) require:

```
Authorization: Bearer vng_live_xxxxxxxxxxxxxxxxxxxxxxxx
```

Keys are issued in the dashboard. The plaintext is shown exactly once.

## POST /v1/chat/completions

OpenAI-compatible. Streaming and non-streaming supported.

### Request

```json
{
  "model": "llama-3.1-8b-vn",
  "messages": [
    {"role": "system", "content": "Bạn là trợ lý thân thiện."},
    {"role": "user",   "content": "Chào bạn."}
  ],
  "stream": true,
  "max_tokens": 256,
  "temperature": 0.7
}
```

### Headers

| Header               | Values                   | Meaning                                             |
| -------------------- | ------------------------ | --------------------------------------------------- |
| `X-VNGPU-Region`     | `hn-vnpt` \| `hcm-viettel` | Pin this request to a region. Overrides Anycast.   |
| `X-VNGPU-Priority`   | `realtime` \| `batch`    | `batch` is 60% cheaper, p99 TTFT ≤ 5 s.            |

If the key has a region pin, the header is ignored.

### Streaming response

Standard OpenAI SSE. The trailing chunk includes a `usage` block:

```
data: {"id":"req_01H...","object":"chat.completion.chunk","choices":[...],"usage":{"prompt_tokens":12,"completion_tokens":48,"total_tokens":60}}

data: [DONE]
```

### Non-streaming response

```json
{
  "id": "req_01H...",
  "object": "chat.completion",
  "created": 1715817600,
  "model": "llama-3.1-8b-vn",
  "choices": [{"index":0,"message":{"role":"assistant","content":"Chào bạn..."},"finish_reason":"stop"}],
  "usage": {"prompt_tokens":12,"completion_tokens":48,"total_tokens":60},
  "vngpu": {
    "region": "hn-vnpt",
    "worker_id": "worker-llama8b-2",
    "ttft_ms": null,
    "total_ms": 612,
    "cost_vnd": 19
  }
}
```

## GET /v1/models

Returns the list of models available in the caller's region. Each entry
includes a `vngpu` block with pricing and tier.

## Errors

All errors use the OpenAI envelope:

```json
{ "error": { "code": "rate_limited", "message": "...", "type": "rate_limit_error", "param": null } }
```

| HTTP | code                            | When                                    |
| ---- | ------------------------------- | --------------------------------------- |
| 400  | `invalid_request`               | Body fails validation                   |
| 400  | `model_unknown`                 | Model id not in catalog                 |
| 400  | `context_length_exceeded`       | Prompt + max_tokens > context window    |
| 401  | `auth_missing` / `auth_invalid` | No or wrong API key                     |
| 403  | `tenant_suspended`              | Billing problem                         |
| 429  | `rate_limited`                  | Per-key RPS exceeded                    |
| 429  | `credits_exhausted`             | Credit balance ≤ 0                      |
| 503  | `no_worker_available`           | No healthy worker for model/region      |
| 504  | `worker_timeout`                | Upstream worker exceeded 120 s          |

Codes are stable. Add codes, never repurpose them.

## Rate limits

Defaults per API key:

- 30 req/s sustained, burst 60
- 50 concurrent streams

Both are tunable per key from the dashboard. Enterprise tier raises both.
The response includes a `Retry-After` header on 429.

## SDK examples

### Python (`openai` SDK)

```python
from openai import OpenAI

client = OpenAI(
    api_key=os.environ["VNGPU_API_KEY"],
    base_url="https://hcm.api.vngpu.vn/v1",
)

stream = client.chat.completions.create(
    model="llama-3.1-8b-vn",
    messages=[{"role": "user", "content": "Chào!"}],
    stream=True,
    extra_headers={"X-VNGPU-Priority": "realtime"},
)
for chunk in stream:
    print(chunk.choices[0].delta.content or "", end="", flush=True)
```

### TypeScript (`openai` SDK)

```ts
import OpenAI from 'openai';

const client = new OpenAI({
  apiKey: process.env.VNGPU_API_KEY!,
  baseURL: 'https://hcm.api.vngpu.vn/v1',
});

const stream = await client.chat.completions.create({
  model: 'llama-3.1-8b-vn',
  messages: [{ role: 'user', content: 'Chào!' }],
  stream: true,
});
for await (const chunk of stream) process.stdout.write(chunk.choices[0]?.delta?.content ?? '');
```
