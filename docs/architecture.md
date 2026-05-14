# Architecture

## The latency problem this exists to solve

A voice agent that interrupts the user when they pause needs **end-to-end
latency under 200 ms** from "user stopped speaking" to "first phoneme of
response audible." The budget shakes out roughly as:

| Stage                              | Budget |
| ---------------------------------- | -----: |
| VAD / endpointing                  |  30 ms |
| Network: client → inference        |  20 ms |
| Time-to-first-token (LLM)          |  80 ms |
| Network: inference → TTS           |  10 ms |
| TTS time-to-first-audio            |  40 ms |
| Network: TTS → client + jitter buf |  20 ms |
| **Total**                          | **200 ms** |

AWS Singapore costs **30–50 ms** for the network leg alone (measured from
FPT, VNPT, Viettel last-mile in HN/HCMC). That's the entire LLM TTFT
budget burned before the GPU sees a request.

We move the GPU into the country.

## Topology

Two clusters, one per major carrier — VNPT in Hanoi, Viettel in HCMC.
Cloudflare Anycast routes each customer to the closest. If a region fails,
traffic shifts to the other region within ~30 s (Cloudflare health checks).

```
                   ┌──── Cloudflare Anycast (TLS terminate) ────┐
                   ▼                                            ▼
        ┌──────────────────────┐                    ┌──────────────────────┐
        │ Hanoi  / VNPT IDC    │                    │ HCMC   / Viettel IDC │
        │ ────────────────     │                    │ ────────────────     │
        │ Gateway × N (Fastify)│                    │ Gateway × N          │
        │ Workers × M (H100)   │                    │ Workers × M (L40S)   │
        │ Postgres primary     │ ◄── streaming  ──► │ Postgres replica     │
        │ Redis cluster        │     replication    │ Redis cluster        │
        │ Kafka cluster        │ ◄─ mirror-maker ─► │ Kafka cluster        │
        └──────────────────────┘                    └──────────────────────┘
```

Postgres uses streaming replication with sync commit to a single in-region
standby and async to the cross-region replica. We tolerate RPO ≈ 0 in-region
and RPO ≤ 5 s cross-region. Billing operates against the cross-region replica
so a region failure doesn't pause invoicing.

## Request lifecycle

1. **Client → Cloudflare**. TLS terminated at the edge. Cloudflare adds a
   `cf-connecting-ip` header.
2. **Cloudflare → Gateway**. Cloudflare Tunnel keeps origin IPs private; the
   gateway only accepts traffic from Cloudflare ASN ranges.
3. **Gateway auth**. Bearer token → argon2id verify (with Redis cache).
4. **Region resolution**. Pin order: API-key region pin → `X-VNGPU-Region`
   header → gateway's own region. If the requested region differs from where
   the request landed, we do *not* cross-region proxy — we 307 with a
   `Location` to the regional hostname. Lower latency, simpler debugging.
5. **Worker selection**. In-memory registry, least-load + random-tie-break.
6. **Stream proxy**. Gateway is a thin proxy; the worker emits OpenAI SSE
   chunks, the gateway forwards them unchanged. We measure TTFT at the
   first byte arrival.
7. **Usage emission**. After the response closes, the gateway publishes one
   `vngpu.usage.v1` Kafka event and writes one row to `usage_events`.
8. **Billing aggregator**. Consumes the Kafka topic, debits tenant credits.
   Idempotent via `billing_processed_events`.

## Capacity model

We size GPU capacity by a single ratio:

```
peak_concurrent_streams = peak_qps × p99_session_seconds
required_gpus           = ceil(peak_concurrent_streams / streams_per_gpu)
```

For Llama-3.1-8B on H100 we measured `streams_per_gpu ≈ 32` at our quality
target (`max_tokens=512`, p99 inter-token ≤ 30 ms). So 1,000 concurrent
voice agents → 32 H100s. We provision 1.5× that for burst headroom.

Spreadsheet model lives in `docs/capacity.xlsx` (generated; not in git).

## Failure modes and what we do about them

| Failure                       | Detection                  | Mitigation                                                                                                |
| ----------------------------- | -------------------------- | --------------------------------------------------------------------------------------------------------- |
| Single worker OOM             | Liveness fail              | K8s restart, gateway drops it from rotation in ≤ 30 s (heartbeat timeout).                                |
| All workers for a model down  | `NoHealthyWorkers` alert   | Gateway 503s with `no_worker_available`; clients retry. Auto-rollback recent worker image if correlated.   |
| Postgres primary loss         | Patroni                    | Failover to in-region standby in ≤ 20 s. Gateway writes to `usage_events` fail open (Kafka still durable). |
| Region power loss             | CF health check            | Cloudflare steers 100% to other region. Workers in surviving region see ~2× load — HPA scales gateway.    |
| Kafka unavailable             | `BillingConsumerLag` alert | Gateway buffers usage events in memory (8 MB ring); billing replays on Kafka return.                      |
| Customer credit ledger corrupt | Sum-of-events check        | Source of truth is `usage_events`; rebuild `tenants.credit_balance_vnd` by replay if needed.              |

## Security boundaries

- **Customer → Gateway**: TLS 1.3 only, HSTS, no plaintext fallback.
- **Gateway → Worker**: mTLS with SPIFFE IDs from in-cluster step-ca. The
  worker token (`WORKER_GATEWAY_TOKEN`) is a defence-in-depth fallback for
  ops bootstrap.
- **Gateway → Postgres**: TLS, mutual cert auth.
- **Pod-to-pod**: default-deny NetworkPolicy. Workers can only be reached
  by the gateway pods; Postgres only by gateway, billing, dashboard.
- **Secrets**: Sealed Secrets in git; controller decrypts in-cluster only.
  CI never sees plaintext.

## What is intentionally *not* here

- **Multi-tenancy in the GPU**: we run one model per worker pod. Mixing
  tenants on a single vLLM instance is fine for security (vLLM scheduler
  separates KV caches) but complicates fault isolation and noisy-neighbour
  pricing. Revisit when we hit volume thresholds.
- **Custom fine-tuning**: the platform offers pretrained Vietnamese
  fine-tunes. Customer fine-tuning is a different product (LoRA + S3) and
  lives in a sibling repo.
- **PII redaction in transit**: customers who need it run it client-side.
  Storing prompts is opt-in and tenant-scoped.
