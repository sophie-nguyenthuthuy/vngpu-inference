# Ship checklist — vngpu-inference

## 1. Hardware

- [ ] **At least one GPU node** per region. Recommended:
  - **Hà Nội (VNPT IDC)**: 1× H100 80GB or 2× L40S
  - **HCMC (Viettel IDC)**: 1× H100 80GB or 2× L40S
  - Stub mode covers dev/CI without GPU.
- [ ] **mTLS dev certs** generated: `./scripts/gen-dev-tls.sh`. For
      production, replace with certs from your CA (Let's Encrypt or
      cert-manager + private CA).

## 2. Cloud provider / colo

- [ ] **VNPT IDC contract** — apply via VNPT Smart Connection. Cross-rack
      VLAN required for gateway ↔ worker private network.
- [ ] **Viettel IDC contract** — apply via Viettel Solutions.
- [ ] **Anycast IP block** for `api.vngpu.vn` — typically arranged through
      VNNIC.

## 3. Model deployment

- [ ] **Pull base models** to each worker host:
      `make worker-gpu MODEL=meta-llama/Llama-3.1-8B-Instruct`
- [ ] **VN-specific fine-tunes** (PhoGPT, Qwen-VN-Instruct): download and
      place under `apps/inference-worker/models/`.

## 4. Auth / billing

- [ ] **Demo API key** issued via `make seed`. For production, build a
      customer-facing console (Phase 2 roadmap) or issue keys manually
      through `gateway/services/api-keys.ts`.
- [ ] **Stripe / VNPay** integration in the billing service if you bill in
      VND. Currently the billing service just aggregates usage — payment
      capture is your own.

## 5. Observability

- [ ] **Prometheus + Grafana** stack (included in compose).
- [ ] **PagerDuty / Slack** for the `ttft-slo` runbook.
- [ ] **Alert thresholds**: TTFT p99 > 180 ms for 5 min → page.

## 6. Smoke before release

```
make smoke PROJECT=vngpu-inference
make bootstrap && make dev && make seed && make smoke    # in repo
```
