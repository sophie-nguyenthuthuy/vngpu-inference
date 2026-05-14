# vngpu-inference

> Edge GPU inference platform for Vietnam. Sub-15ms first-token latency for Vietnamese voice agents, chatbots, and RAG.

[![License](https://img.shields.io/badge/license-Apache--2.0-blue.svg)](LICENSE)
[![CI](https://github.com/vngpu/inference/actions/workflows/ci.yml/badge.svg)](.github/workflows/ci.yml)

## Why

AWS Singapore → Vietnam adds 30–50 ms of RTT before a single token is generated. For a realtime voice agent that needs to interrupt within 200 ms, half the budget is gone before the GPU has even seen the request. `vngpu-inference` runs **H100 / L40S clusters inside VNPT and Viettel IDCs in Hanoi and HCMC**, exposes an **OpenAI-compatible API**, and bills per token in VND.

| Target SLO                 | Value                       |
| -------------------------- | --------------------------- |
| TTFT (Llama-3.1-8B, ≤512t) | p50 ≤ 80 ms · p99 ≤ 180 ms  |
| Throughput per H100        | ≥ 3,500 output tok/s        |
| Network RTT (HN ↔ HN ISP)  | p99 ≤ 8 ms                  |
| API availability           | 99.9 % monthly              |
| Region failover            | < 30 s automatic            |

## Architecture

```
        ┌─────────────────────────────────────────────────────────┐
        │                  Public ingress (Anycast)               │
        │            api.vngpu.vn  ─  *.region.vngpu.vn           │
        └───────────────┬─────────────────────────┬───────────────┘
                        │                         │
            ┌───────────▼──────────┐  ┌───────────▼──────────┐
            │  Gateway (Fastify)   │  │  Gateway (Fastify)   │
            │  VNPT IDC Hanoi      │  │  Viettel IDC HCMC    │
            │  - Auth / API keys   │  │  - Auth / API keys   │
            │  - Rate limit (Redis)│  │  - Rate limit (Redis)│
            │  - Token accounting  │  │  - Token accounting  │
            │  - Streaming proxy   │  │  - Streaming proxy   │
            └───────────┬──────────┘  └───────────┬──────────┘
                        │                         │
            ┌───────────▼──────────┐  ┌───────────▼──────────┐
            │  vLLM workers (H100) │  │  vLLM workers (L40S) │
            │  - Llama-3.1-8B-VN   │  │  - Qwen2.5-7B-VN     │
            │  - PhoGPT-4B-Chat    │  │  - Whisper-large-v3  │
            │  - Embedding-bge-vi  │  │  - bge-reranker-vi   │
            └───────────┬──────────┘  └───────────┬──────────┘
                        │                         │
            ┌───────────▼─────────────────────────▼──────────┐
            │   Postgres (primary HN, replica HCMC)          │
            │   - users, api_keys, usage_events, invoices    │
            │   Kafka (usage stream) → Billing service       │
            └────────────────────────────────────────────────┘
```

See [docs/architecture.md](docs/architecture.md) for the full design, capacity model, and failure analysis.

## Repository layout

```
apps/
  gateway/            TypeScript · Fastify · OpenAI-compatible API
  inference-worker/   Python · vLLM · GPU worker, registers with gateway
  billing/            Python · FastAPI · per-token billing, VND invoices, VAT
  dashboard/          Next.js 14 · customer portal (keys, usage, invoices)
packages/
  db/                 Drizzle schema + migrations (shared by gateway + dashboard)
  shared/             Shared TypeScript types, error codes, pricing tables
infra/
  terraform/          IaC for VNPT and Viettel IDCs (BGP, IPMI, bare-metal)
  k8s/                Kustomize base + per-region overlays
  monitoring/         Prometheus rules, Grafana dashboards, Alertmanager
  nginx/              Edge TLS termination, mTLS to gateway
docs/                 Architecture, API, deployment, pricing, runbooks
scripts/              Local bootstrap, seeding, smoke tests
load-tests/           k6 scenarios for TTFT and throughput SLO checks
```

## Quick start (local development)

Requirements: Docker 24+, Node 20, pnpm 9, Python 3.11, optionally an NVIDIA GPU.

```bash
git clone https://github.com/vngpu/inference.git vngpu-inference
cd vngpu-inference
cp .env.example .env
make bootstrap        # installs deps, generates JWT keys, seeds DB
make dev              # docker compose up: postgres, redis, kafka, gateway, dashboard
make seed             # creates a demo tenant + API key, prints it
make smoke            # chat-completions call against the local CPU stub worker
```

Without a GPU the worker runs in **stub mode** and returns deterministic Vietnamese tokens — enough to exercise the gateway, billing, and dashboard end to end. With a GPU:

```bash
make worker-gpu MODEL=meta-llama/Llama-3.1-8B-Instruct
```

## Calling the API

The gateway is a strict superset of the OpenAI `/v1/chat/completions` schema, so any OpenAI SDK works unchanged.

```bash
curl https://api.vngpu.vn/v1/chat/completions \
  -H "Authorization: Bearer $VNGPU_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "model": "llama-3.1-8b-vn",
    "messages": [{"role": "user", "content": "Chào bạn, hôm nay Hà Nội thế nào?"}],
    "stream": true,
    "max_tokens": 256
  }'
```

Region pinning (for voice agents that need < 15 ms RTT):

```
X-VNGPU-Region: hn-vnpt        # or hcm-viettel
X-VNGPU-Priority: realtime     # realtime | batch (batch is 60% cheaper)
```

Full reference: [docs/api.md](docs/api.md).

## Pricing model

Billed per 1 K tokens in VND, separately for input and output. Pricing is stored in [packages/shared/src/pricing.ts](packages/shared/src/pricing.ts) and reloaded by the gateway on SIGHUP — no deploy needed to change rates.

| Model                       | Input (VND / 1K tok) | Output (VND / 1K tok) |
| --------------------------- | -------------------: | --------------------: |
| llama-3.1-8b-vn             |                  120 |                   360 |
| qwen2.5-7b-vn               |                  120 |                   360 |
| phogpt-4b-chat              |                   60 |                   180 |
| llama-3.1-70b-vn            |                  900 |                 2,700 |
| whisper-large-v3 (per min)  |                  400 |                     — |
| bge-m3-vi (embeddings)      |                   30 |                     — |

Batch tier (`X-VNGPU-Priority: batch`) applies a 0.4× multiplier, with a soft SLO of TTFT ≤ 5 s.

## Operations

- Runbooks: [docs/runbooks/](docs/runbooks/)
- On-call rotation: defined in `infra/monitoring/alertmanager.yml`
- Status page: status.vngpu.vn (driven by the same Prometheus that drives alerts — single source of truth)

## Security

- API keys are stored as Argon2id hashes; the plaintext is shown exactly once on creation.
- All traffic between gateway and workers is mTLS with SPIFFE identities issued by an in-cluster step-ca.
- Customer prompts are **not** persisted by default. Opt-in logging is per-API-key and goes to a tenant-scoped Postgres schema.
- Vulnerability disclosure: security@vngpu.vn (GPG key in [docs/security.md](docs/security.md)).

## License

Apache 2.0 — see [LICENSE](LICENSE).
